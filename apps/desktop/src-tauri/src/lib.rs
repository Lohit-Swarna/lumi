//! Lumi desktop app: an on-device meeting companion.
//!
//! - runs the bundled engine (`lumi-api` sidecar) with `MA_DESKTOP=1`, which runs the language
//!   model itself (bundled `llama-server`) and downloads models on first launch;
//! - shows Lumi, a small orb that stays on the edge of the screen (`companion` window), notices
//!   meetings (`detect/`), asks "Hey, can I join in?" and listens on this computer (`capture/`);
//! - lives in the tray / menu bar; the main window shows settings and the dashboard.

pub mod api;
pub mod audio;
pub mod auth;
pub mod capture;
pub mod commands;
pub mod companion;
pub mod crash;
pub mod detect;
pub mod docker;
pub mod engine_link;
pub mod events;
pub mod health;
pub mod nmhost;
pub mod notify;
pub mod ollama;
pub mod settings;
pub mod sidecar;
pub mod tray;
pub mod updater;

use health::{BackendHealth, OllamaStatus};
use serde::Serialize;
use settings::{LlmRuntime, SettingsStore};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Emitter, Manager, RunEvent, WindowEvent};

pub const MAIN_WINDOW: &str = "main";
pub const STATUS_EVENT: &str = "services-status";

/// Latest results of the periodic health checks.
#[derive(Serialize, Clone, Debug, Default)]
pub struct ServicesStatus {
    pub backend_url: String,
    pub backend_mode: String,
    pub llm_runtime: String,
    pub backend: BackendHealth,
    pub sidecar: Option<sidecar::SidecarInfo>,
    pub ollama_url: String,
    /// only checked when the "own server" runtime is selected
    pub ollama: OllamaStatus,
    pub ollama_installed: bool,
    pub ollama_started_by_app: bool,
    pub checked_at_ms: u128,
}

pub struct AppState {
    pub settings: SettingsStore,
    pub sidecar: sidecar::Sidecar,
    pub ollama: ollama::OllamaProcess,
    pub status: Mutex<ServicesStatus>,
    pub companion: companion::Companion,
    /// URL of the bundled shell page, captured at startup (tauri://localhost/ on Linux/macOS,
    /// http://tauri.localhost/ on Windows, the Vite dev server in development).
    pub shell_url: Mutex<Option<url::Url>>,
    pub quitting: AtomicBool,
    pub http: reqwest::Client,
}

impl AppState {
    pub fn new(settings: SettingsStore) -> Self {
        Self {
            settings,
            sidecar: sidecar::Sidecar::default(),
            ollama: ollama::OllamaProcess::default(),
            status: Mutex::new(ServicesStatus::default()),
            companion: companion::Companion::default(),
            shell_url: Mutex::new(None),
            quitting: AtomicBool::new(false),
            http: health::client(),
        }
    }
}

/// Run one round of health checks and notify the UI.
pub async fn refresh_status(app: &tauri::AppHandle) -> ServicesStatus {
    let state = app.state::<AppState>();
    let s = state.settings.get();
    let backend_url = s.backend_url();
    let ollama_url = s.ollama_base();
    let check_ollama = s.llm_runtime == LlmRuntime::Ollama;
    let token = s.token();
    let (backend, ollama) = tokio::join!(health::check_backend_with(&state.http, &backend_url, token.as_deref()), async {
        if check_ollama {
            health::check_ollama(&state.http, &ollama_url).await
        } else {
            OllamaStatus::default()
        }
    });
    if s.runs_local_engine() && backend.up {
        state.sidecar.mark_running();
    }
    let side = s.runs_local_engine().then(|| state.sidecar.info());
    let starting = side
        .as_ref()
        .map(|i| matches!(i.state, sidecar::SidecarState::Starting | sidecar::SidecarState::Restarting))
        .unwrap_or(false);
    let previous_up = state.status.lock().unwrap().backend.up;
    let st = ServicesStatus {
        backend_url: backend_url.clone(),
        backend_mode: serde_json::to_value(s.backend_mode).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default(),
        llm_runtime: serde_json::to_value(s.llm_runtime).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default(),
        backend: backend.clone(),
        sidecar: side,
        ollama_url,
        ollama,
        ollama_installed: check_ollama && ollama::find_binary().is_some(),
        ollama_started_by_app: state.ollama.started_by_us(),
        checked_at_ms: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0),
    };
    *state.status.lock().unwrap() = st.clone();
    if !previous_up && st.backend.up {
        // the engine (re)started: learn who is signed in, for the extension (engine.json)
        let h = app.clone();
        tauri::async_runtime::spawn(async move { companion::refresh_account(&h).await });
    }
    companion::set_backend_up(app, backend.up, starting || (!backend.up && state.sidecar.is_desired()));
    let _ = app.emit(STATUS_EVENT, &st);
    // The backend went away while the window shows the dashboard: go back to the shell, which
    // explains what happened instead of a browser error page.
    if previous_up && !st.backend.up {
        if let Some(w) = app.get_webview_window(MAIN_WINDOW) {
            if w.url().map(|u| u.as_str().starts_with(&backend_url)).unwrap_or(false) {
                let _ = commands::show_shell(app, "status");
            }
        }
    }
    st
}

fn spawn_health_loop(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut rounds = 0u64;
        loop {
            refresh_status(&app).await;
            rounds += 1;
            // pick up settings changed in the dashboard every minute or so
            if rounds % 6 == 0 && app.state::<AppState>().status.lock().unwrap().backend.up {
                companion::refresh_settings(&app).await;
            }
            // Faster checks while the backend is starting so the UI turns green promptly.
            let fast = {
                let st = app.state::<AppState>();
                let s = st.status.lock().unwrap();
                !s.backend.up && st.sidecar.is_desired()
            };
            tokio::time::sleep(if fast { Duration::from_secs(1) } else { health::CHECK_INTERVAL }).await;
        }
    });
}

fn spawn_detector(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    let provider = detect::reporter::SystemSignals::new(state.companion.capturing.clone());
    let ctl = state.companion.detect.clone();
    // start paused; companion::emit() un-pauses once onboarding and setup are done
    ctl.paused.store(true, Ordering::Relaxed);
    let handle = app.clone();
    detect::reporter::spawn(Box::new(provider), ctl, detect::reporter::default_interval(), move |ev| {
        let h = handle.clone();
        tauri::async_runtime::spawn(async move { companion::on_detect_event(&h, ev).await });
    });
}

fn shutdown_services(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    state.companion.detect.stop.store(true, Ordering::Relaxed);
    if let Some(c) = state.companion.capture.lock().unwrap().take() {
        c.stop(true);
    }
    state.sidecar.stop(Duration::from_secs(5));
    state.ollama.stop();
    engine_link::unpublish();
}

/// Before an update replaces the program: stop capture and the engine (idempotent).
pub fn shutdown_for_update(app: &tauri::AppHandle) {
    shutdown_services(app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // opt-in crash reports (crash.rs): where the engine keeps its data until the settings say otherwise
    if let Some(dir) = engine_link::app_data_dir() {
        crash::set_dir(&dir.join("data"));
    }
    crash::install_panic_hook();
    let autostarted = std::env::args().any(|a| a == "--minimized" || a == "--autostart" || a == nmhost::BACKGROUND_ARG);

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            commands::open_lumi(app);
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .setup(move |app| {
            let config_dir = app.path().app_config_dir()?;
            // v4: tokens of the engine this app runs, then engine.json and the browser hosts
            let link_dir = engine_link::app_data_dir().or_else(|| app.path().app_data_dir().ok());
            if let Some(dir) = &link_dir {
                engine_link::init_tokens(dir);
            }
            let store = SettingsStore::open(config_dir.join("settings.json"));
            let settings = store.get();
            crash::set_dir(&sidecar::resolve_paths(app.handle(), &settings).data_dir);
            engine_link::publish(&settings);
            std::thread::spawn(|| {
                let r = nmhost::install_manifests();
                log::info!("browser connection installed for {} places", r.written.len());
                for e in r.errors {
                    log::warn!("browser connection: {e}");
                }
            });
            app.manage(AppState::new(store));
            // v4 accounts: "Continue with Google / GitHub / Microsoft / Claude" (auth/)
            auth::setup(app.handle());

            let window = app.get_webview_window(MAIN_WINDOW).expect("main window");
            *app.state::<AppState>().shell_url.lock().unwrap() = window.url().ok();
            // start minimized to the companion: the main window opens from the tray or the orb
            let _ = window.hide();
            commands::set_dock(app.handle(), false);

            tray::create(app.handle())?;

            if let Some(c) = app.get_webview_window(companion::WINDOW) {
                let _ = c.set_visible_on_all_workspaces(true);
                let _ = c.set_shadow(false);
            }
            if settings.onboarding_done {
                companion::apply_geometry(app.handle());
                if settings.companion.show_companion {
                    companion::set_visible(app.handle(), true);
                }
                // Keep the OS login item in line with the stored preference.
                use tauri_plugin_autostart::ManagerExt;
                let al = app.autolaunch();
                if al.is_enabled().unwrap_or(false) != settings.autostart {
                    let _ = if settings.autostart { al.enable() } else { al.disable() };
                }
            } else if !autostarted {
                commands::show_onboarding(app.handle());
            }

            if settings.start_services_on_launch {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = commands::start_services_inner(&handle).await {
                        log::error!("could not start Lumi's engine: {e}");
                    }
                });
            }
            // v4: auto-updates (release builds with an update key only)
            if let Some(p) = updater::plugin() {
                app.handle().plugin(p)?;
                updater::spawn(app.handle().clone());
            }
            spawn_health_loop(app.handle().clone());
            events::spawn(app.handle().clone());
            spawn_detector(app.handle());
            companion::emit(app.handle());
            Ok(())
        })
        .on_page_load(|webview, payload| {
            if webview.label() == MAIN_WINDOW && payload.event() == tauri::webview::PageLoadEvent::Finished {
                let w: &tauri::Webview = webview;
                commands::on_main_page_loaded(webview.app_handle(), w, payload.url());
            }
        })
        .on_window_event(|window, event| {
            let label = window.label();
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    // try_state: window events can arrive before setup has managed AppState (Windows)
                    let quitting = window.app_handle().try_state::<AppState>().map_or(true, |s| s.quitting.load(Ordering::SeqCst));
                    if (label == MAIN_WINDOW || label == companion::WINDOW) && !quitting {
                        api.prevent_close();
                        let _ = window.hide();
                        commands::update_dock(window.app_handle());
                    }
                }
                WindowEvent::Destroyed if label == commands::ONBOARDING_WINDOW => commands::update_dock(window.app_handle()),
                WindowEvent::Moved(_) if label == companion::WINDOW => companion::on_moved(window.app_handle()),
                WindowEvent::Focused(false) if label == companion::WINDOW => {
                    // clicking elsewhere closes the panel
                    let app = window.app_handle().clone();
                    let in_panel = app
                        .try_state::<AppState>()
                        .is_some_and(|s| s.companion.state.lock().unwrap().mode == companion::layout::Mode::Panel);
                    if in_panel {
                        tauri::async_runtime::spawn(async move {
                            tokio::time::sleep(Duration::from_millis(150)).await;
                            let still = app.get_webview_window(companion::WINDOW).and_then(|w| w.is_focused().ok()).unwrap_or(false);
                            if !still {
                                companion::set_mode(&app, companion::layout::Mode::Idle);
                                companion::settle(&app);
                            }
                        });
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_status,
            commands::refresh,
            commands::get_settings,
            commands::save_settings,
            commands::start_services,
            commands::stop_services,
            commands::open_dashboard,
            commands::open_lumi_window,
            commands::open_settings,
            commands::open_in_browser,
            commands::open_external,
            commands::open_url,
            commands::open_system_settings,
            commands::request_microphone,
            commands::backend_info,
            commands::api_request,
            commands::list_audio_devices,
            commands::set_audio_devices,
            commands::ollama_models,
            commands::ollama_pull,
            commands::get_paths,
            commands::open_path,
            commands::system_info,
            commands::onboarding_set_step,
            commands::onboarding_finish,
            commands::show_onboarding_window,
            commands::companion_state,
            commands::companion_set_mode,
            commands::companion_drag_start,
            commands::companion_drag_end,
            commands::companion_respond,
            commands::companion_leave,
            commands::companion_rejoin,
            commands::update_info,
            commands::update_check,
            commands::update_restart,
            commands::companion_screen_permission,
            commands::companion_tool_approval,
            commands::open_dashboard_page,
            commands::companion_pause,
            commands::companion_get_settings,
            commands::companion_update_settings,
            commands::companion_set_visible,
            commands::companion_ask,
            commands::companion_dismiss_toast,
            commands::companion_context_menu,
            commands::set_voice_muted,
            commands::licences,
            auth::auth_state,
            auth::auth_sign_in,
            auth::auth_cancel,
            auth::auth_calendar_consent,
            auth::auth_calendar_skip,
            auth::auth_switch,
            auth::auth_sign_out,
            auth::auth_continue_without_account,
            auth::auth_delete_all_data,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Lumi");

    app.run(|app, event| match event {
        RunEvent::ExitRequested { api, code, .. } => {
            // Closing the last window must not quit: Lumi lives in the tray. Only an explicit
            // exit (tray "Quit", code = Some) ends it.
            if code.is_none() && !app.try_state::<AppState>().map_or(true, |s| s.quitting.load(Ordering::SeqCst)) {
                api.prevent_exit();
            }
        }
        RunEvent::Exit => shutdown_services(app),
        _ => {}
    });
}
