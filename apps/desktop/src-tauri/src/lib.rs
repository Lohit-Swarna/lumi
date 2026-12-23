//! MeetMind AI desktop app: a tray app that manages the local services (bundled backend sidecar,
//! Ollama, optional Docker) and shows the dashboard served by the backend.

pub mod audio;
pub mod commands;
pub mod docker;
pub mod health;
pub mod ollama;
pub mod settings;
pub mod sidecar;
pub mod tray;

use health::{BackendHealth, OllamaStatus};
use serde::Serialize;
use settings::{BackendMode, SettingsStore};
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
    pub backend: BackendHealth,
    pub sidecar: Option<sidecar::SidecarInfo>,
    pub ollama_url: String,
    pub ollama: OllamaStatus,
    pub ollama_installed: bool,
    pub ollama_started_by_app: bool,
    pub checked_at_ms: u128,
    pub tray_line: String,
}

pub struct AppState {
    pub settings: SettingsStore,
    pub sidecar: sidecar::Sidecar,
    pub ollama: ollama::OllamaProcess,
    pub status: Mutex<ServicesStatus>,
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
            shell_url: Mutex::new(None),
            quitting: AtomicBool::new(false),
            http: health::client(),
        }
    }
}

/// Run one round of health checks, update the tray and notify the UI.
pub async fn refresh_status(app: &tauri::AppHandle) -> ServicesStatus {
    let state = app.state::<AppState>();
    let s = state.settings.get();
    let backend_url = s.backend_url();
    let ollama_url = s.ollama_base();
    let (backend, ollama) = tokio::join!(
        health::check_backend(&state.http, &backend_url),
        health::check_ollama(&state.http, &ollama_url)
    );
    if s.backend_mode == BackendMode::Sidecar && backend.up {
        state.sidecar.mark_running();
    }
    let side = (s.backend_mode == BackendMode::Sidecar).then(|| state.sidecar.info());
    let starting = side
        .as_ref()
        .map(|i| matches!(i.state, sidecar::SidecarState::Starting | sidecar::SidecarState::Restarting))
        .unwrap_or(false);
    let previous_up = state.status.lock().unwrap().backend.up;
    let st = ServicesStatus {
        tray_line: health::status_line(backend.up, starting, ollama.up),
        backend_url: backend_url.clone(),
        backend_mode: serde_json::to_value(s.backend_mode).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default(),
        backend,
        sidecar: side,
        ollama_url,
        ollama,
        ollama_installed: ollama::find_binary().is_some(),
        ollama_started_by_app: state.ollama.started_by_us(),
        checked_at_ms: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0),
    };
    *state.status.lock().unwrap() = st.clone();
    tray::set_status_line(app, &st.tray_line);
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
        loop {
            refresh_status(&app).await;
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

fn shutdown_services(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    state.sidecar.stop(Duration::from_secs(5));
    state.ollama.stop();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let start_hidden_flag = std::env::args().any(|a| a == "--minimized" || a == "--autostart");

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            commands::show_main_window(app);
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .setup(move |app| {
            let config_dir = app.path().app_config_dir()?;
            let store = SettingsStore::open(config_dir.join("settings.json"));
            let settings = store.get();
            app.manage(AppState::new(store));

            let window = app.get_webview_window(MAIN_WINDOW).expect("main window");
            *app.state::<AppState>().shell_url.lock().unwrap() = window.url().ok();

            tray::create(app.handle())?;

            if settings.start_minimized || start_hidden_flag {
                let _ = window.hide();
            } else {
                let _ = window.show();
                let _ = window.set_focus();
            }

            // Keep the OS login item in line with the stored preference.
            {
                use tauri_plugin_autostart::ManagerExt;
                let al = app.autolaunch();
                let enabled = al.is_enabled().unwrap_or(false);
                if settings.autostart != enabled {
                    let _ = if settings.autostart { al.enable() } else { al.disable() };
                }
            }

            if settings.start_services_on_launch {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = commands::start_services_inner(&handle).await {
                        log::error!("could not start services: {e}");
                    }
                });
            }
            spawn_health_loop(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let quitting = window.app_handle().state::<AppState>().quitting.load(Ordering::SeqCst);
                if window.label() == MAIN_WINDOW && !quitting {
                    api.prevent_close();
                    let _ = window.hide();
                }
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
            commands::open_in_browser,
            commands::open_url,
            commands::backend_info,
            commands::list_audio_devices,
            commands::set_audio_devices,
            commands::ollama_models,
            commands::ollama_pull,
            commands::ollama_start,
            commands::get_paths,
            commands::open_path,
        ])
        .build(tauri::generate_context!())
        .expect("error while building MeetMind AI");

    app.run(|app, event| match event {
        RunEvent::ExitRequested { api, code, .. } => {
            // Closing the last window must not quit: the app lives in the tray. Only an explicit
            // exit (tray "Quit", code = Some) ends it.
            if code.is_none() && !app.state::<AppState>().quitting.load(Ordering::SeqCst) {
                api.prevent_exit();
            }
        }
        RunEvent::Exit => shutdown_services(app),
        _ => {}
    });
}
