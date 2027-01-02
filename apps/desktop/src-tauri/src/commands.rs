//! Tauri commands used by the bundled pages (main shell, onboarding, companion) and the tray.

use crate::api::{self, Api};
use crate::companion::{self, layout::Mode};
use crate::settings::{BackendMode, LlmRuntime, Settings};
use crate::{audio, docker, health, ollama, refresh_status, sidecar, AppState, ServicesStatus, MAIN_WINDOW};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Duration;
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

pub const PULL_EVENT: &str = "model-pull";
pub const ONBOARDING_WINDOW: &str = "onboarding";

/// macOS: Lumi lives in the menu bar without a Dock icon, except while one of its normal windows
/// (settings / dashboard, onboarding) is open.
pub fn set_dock(app: &AppHandle, regular: bool) {
    #[cfg(target_os = "macos")]
    {
        let policy = if regular { tauri::ActivationPolicy::Regular } else { tauri::ActivationPolicy::Accessory };
        let _ = app.set_activation_policy(policy);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, regular);
}

/// Back to menu-bar only when no normal window is visible.
pub fn update_dock(app: &AppHandle) {
    let visible = [MAIN_WINDOW, ONBOARDING_WINDOW]
        .iter()
        .any(|l| app.get_webview_window(l).and_then(|w| w.is_visible().ok()).unwrap_or(false));
    set_dock(app, visible);
}

pub fn show_main_window(app: &AppHandle) {
    set_dock(app, true);
    if let Some(w) = app.get_webview_window(MAIN_WINDOW) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Open the first-run window (or bring it to the front).
pub fn show_onboarding(app: &AppHandle) {
    set_dock(app, true);
    if let Some(w) = app.get_webview_window(ONBOARDING_WINDOW) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        return;
    }
    let built = WebviewWindowBuilder::new(app, ONBOARDING_WINDOW, WebviewUrl::App("onboarding.html".into()))
        .title("Welcome to Lumi")
        .inner_size(920.0, 640.0)
        .min_inner_size(820.0, 600.0)
        .center()
        .resizable(true)
        .background_color(tauri::window::Color(11, 11, 14, 255))
        .build();
    if let Err(e) = built {
        log::error!("could not open onboarding: {e}");
    }
}

/// "Open Lumi": the dashboard when everything is ready, otherwise the status page.
pub fn open_lumi(app: &AppHandle) {
    // A second launch can reach this (single-instance callback) while the first is still in setup.
    let Some(state) = app.try_state::<AppState>() else { return };
    if !state.settings.get().onboarding_done {
        show_onboarding(app);
        return;
    }
    let up = state.status.lock().unwrap().backend.up;
    let ready = state.companion.state.lock().unwrap().setup.ready;
    if up && ready {
        let _ = open_dashboard(app.clone(), None);
    } else {
        let _ = show_shell(app, "status");
    }
}

/// Navigate the main window back to the bundled shell, on the given view.
pub fn show_shell(app: &AppHandle, view: &str) -> Result<(), String> {
    let state = app.state::<AppState>();
    let base = state.shell_url.lock().unwrap().clone().ok_or("shell URL unknown")?;
    let mut url = base.clone();
    url.set_fragment(Some(&format!("/{view}")));
    let w = app.get_webview_window(MAIN_WINDOW).ok_or("no main window")?;
    let on_shell = w
        .url()
        .map(|u| u.scheme() == base.scheme() && u.host_str() == base.host_str() && u.port() == base.port() && u.path() == base.path())
        .unwrap_or(false);
    if on_shell {
        // Same document: change the hash only, the shell listens for hashchange.
        let _ = w.eval(format!("window.location.hash = {:?}", format!("#/{view}")));
    } else {
        w.navigate(url).map_err(|e| e.to_string())?;
    }
    show_main_window(app);
    Ok(())
}

pub fn set_autostart(app: &AppHandle, on: bool) {
    use tauri_plugin_autostart::ManagerExt;
    let al = app.autolaunch();
    let r = if on { al.enable() } else { al.disable() };
    if let Err(e) = r {
        log::warn!("login item: {e}");
    }
    let _ = app.state::<AppState>().settings.update(|s| s.autostart = on);
}

pub async fn start_services_inner(app: &AppHandle) -> Result<String, String> {
    let state = app.state::<AppState>();
    let s = state.settings.get();
    let mut notes: Vec<String> = Vec::new();

    // v4 team server: the engine runs on the company's server; nothing to start here.
    if let Some(t) = s.team() {
        notes.push(format!("using your team's Lumi at {}", t.url));
        crate::engine_link::publish(&s);
        refresh_status(app).await;
        return Ok(notes.join("; "));
    }

    // Advanced "own server": start a local Ollama when asked to manage it.
    if s.llm_runtime == LlmRuntime::Ollama && s.backend_mode == BackendMode::Sidecar {
        let ol = health::check_ollama(&state.http, &s.ollama_base()).await;
        if !ol.up && s.manage_ollama && ollama::local_bind(&s.ollama_url).is_some() && ollama::find_binary().is_some() {
            let log_dir = sidecar::resolve_paths(app, &s).log_dir;
            match state.ollama.start(&s.ollama_url, &log_dir) {
                Ok(pid) => notes.push(format!("started the model server (pid {pid})")),
                Err(e) => notes.push(e),
            }
        }
    }

    match s.backend_mode {
        BackendMode::Sidecar => {
            let already = health::check_backend_with(&state.http, &s.backend_url(), s.token().as_deref()).await;
            if already.up {
                state.sidecar.mark_external();
                notes.push(format!("Lumi is already running at {}", s.backend_url()));
            } else if !state.sidecar.is_desired() && sidecar::port_in_use(s.backend_port) {
                return Err(format!(
                    "Port {} is used by another program. Choose another port in Settings > Advanced.",
                    s.backend_port
                ));
            } else {
                state.sidecar.start(app, &s)?;
                notes.push("starting".into());
            }
        }
        BackendMode::Docker => {
            let dir = PathBuf::from(s.docker_compose_dir.clone().unwrap_or_default());
            let out = tauri::async_runtime::spawn_blocking(move || docker::run(&dir, "up"))
                .await
                .map_err(|e| e.to_string())??;
            notes.push(format!("docker compose up: {}", out.trim()));
        }
        BackendMode::External => notes.push(format!("using the server at {}", s.backend_url())),
    }
    refresh_status(app).await;
    Ok(notes.join("; "))
}

pub async fn stop_services_inner(app: &AppHandle) -> Result<String, String> {
    let s = app.state::<AppState>().settings.get();
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let st = handle.state::<AppState>();
        st.sidecar.stop(Duration::from_secs(5));
        st.ollama.stop();
    })
    .await
    .map_err(|e| e.to_string())?;
    let mut msg = String::from("stopped");
    if s.backend_mode == BackendMode::Docker {
        if let Some(dir) = s.docker_compose_dir.clone() {
            let out = tauri::async_runtime::spawn_blocking(move || docker::run(&PathBuf::from(dir), "stop"))
                .await
                .map_err(|e| e.to_string())??;
            msg = format!("docker compose stop: {}", out.trim());
        }
    }
    refresh_status(app).await;
    Ok(msg)
}

// ------------------------------------------------------------------------------- shell commands

#[tauri::command]
pub fn get_status(state: State<'_, AppState>) -> ServicesStatus {
    state.status.lock().unwrap().clone()
}

#[tauri::command]
pub async fn refresh(app: AppHandle) -> ServicesStatus {
    refresh_status(&app).await
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Settings {
    state.settings.get()
}

#[tauri::command]
pub async fn save_settings(app: AppHandle, settings: Settings) -> Result<Settings, String> {
    let state = app.state::<AppState>();
    let before = state.settings.get();
    // fields owned by other flows are kept
    let mut next = settings;
    next.companion = before.companion.clone();
    next.companion_positions = before.companion_positions.clone();
    next.companion_monitor = before.companion_monitor.clone();
    next.onboarding_done = before.onboarding_done;
    let saved = state.settings.set(next)?;
    if before.autostart != saved.autostart {
        set_autostart(&app, saved.autostart);
    }
    let restart = before.backend_mode != saved.backend_mode
        || before.llm_runtime != saved.llm_runtime
        || before.search_backend != saved.search_backend
        || before.backend_port != saved.backend_port
        || before.ollama_url != saved.ollama_url
        || before.ollama_model != saved.ollama_model
        || before.data_dir != saved.data_dir
        || before.extra_env != saved.extra_env;
    let team_changed = before.team_server != saved.team_server;
    crate::engine_link::publish(&saved);
    if team_changed {
        // Switch between the engine on this computer and the team server.
        let h = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = stop_services_inner(&h).await;
            let _ = start_services_inner(&h).await;
            crate::companion::refresh_settings(&h).await;
        });
    } else if restart && state.sidecar.is_desired() {
        let h = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = stop_services_inner(&h).await;
            let _ = start_services_inner(&h).await;
        });
    }
    refresh_status(&app).await;
    Ok(saved)
}

#[tauri::command]
pub async fn start_services(app: AppHandle) -> Result<String, String> {
    start_services_inner(&app).await
}

#[tauri::command]
pub async fn stop_services(app: AppHandle) -> Result<String, String> {
    stop_services_inner(&app).await
}

/// The engine this app runs needs its local token: hand it to the dashboard page (same origin as
/// the engine) through its own storage key, once; the page reloads with it.
pub fn dashboard_token_script(token: &str) -> String {
    let t = serde_json::to_string(token).unwrap_or_else(|_| "\"\"".into());
    format!(
        "(function(){{try{{var t={t};if(localStorage.getItem('lumi.token')!==t){{localStorage.setItem('lumi.token',t);location.reload();}}}}catch(e){{}}}})();"
    )
}

/// Same scheme, host and port?
pub fn same_origin(a: &url::Url, base: &str) -> bool {
    url::Url::parse(base).map(|b| b.origin() == a.origin()).unwrap_or(false)
}

/// A page finished loading in the main window: when it is the dashboard of the engine this app
/// talks to, make sure it has the token.
pub fn on_main_page_loaded(app: &AppHandle, webview: &tauri::Webview, url: &url::Url) {
    // The main window's first page (the app's own shell) can finish loading before setup has managed
    // AppState; that page is never the backend's, so there is nothing to do yet.
    let Some(state) = app.try_state::<AppState>() else { return };
    let s = state.settings.get();
    if !same_origin(url, &s.backend_url()) {
        return;
    }
    if let Some(token) = s.token() {
        let _ = webview.eval(dashboard_token_script(&token));
    }
}

/// Show the dashboard (served by the backend) in the main window.
#[tauri::command]
pub fn open_dashboard(app: AppHandle, path: Option<String>) -> Result<(), String> {
    let base = app.state::<AppState>().settings.get().backend_url();
    let path = path.unwrap_or_default();
    if path.contains("://") || path.starts_with("//") {
        return Err("invalid dashboard path".into());
    }
    let url = url::Url::parse(&format!("{base}/{}", path.trim_start_matches('/'))).map_err(|e| e.to_string())?;
    let w = app.get_webview_window(MAIN_WINDOW).ok_or("no main window")?;
    w.navigate(url).map_err(|e| e.to_string())?;
    show_main_window(&app);
    Ok(())
}

/// Dashboard path of a meeting's page (`/meetings/:id`), or of "Ask your meetings" (`/ask`).
pub fn dashboard_page(page: &str, meeting_id: Option<&str>) -> Result<String, String> {
    match page {
        "meeting" => {
            let id = meeting_id.map(str::trim).filter(|m| !m.is_empty()).ok_or("Lumi isn't in a meeting right now.")?;
            Ok(format!("meetings/{}", companion::urlencode(id)))
        }
        "ask" => Ok("ask".into()),
        _ => Err("unknown page".into()),
    }
}

/// Open the dashboard page of the current meeting, or "Ask your meetings".
pub fn open_page(app: &AppHandle, page: &str) -> Result<(), String> {
    let meeting = app.state::<AppState>().companion.state.lock().unwrap().meeting.as_ref().map(|m| m.meeting_id.clone());
    let path = dashboard_page(page, meeting.as_deref())?;
    open_dashboard(app.clone(), Some(path))
}

/// "Open meeting page" (`page = "meeting"`) and "Ask your meetings" (`page = "ask"`).
#[tauri::command]
pub fn open_dashboard_page(app: AppHandle, page: String) -> Result<(), String> {
    open_page(&app, &page)
}

#[tauri::command]
pub fn open_lumi_window(app: AppHandle) {
    open_lumi(&app)
}

#[tauri::command]
pub fn open_settings(app: AppHandle, section: Option<String>) -> Result<(), String> {
    let view = match section.as_deref() {
        Some(s) if s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') => format!("settings/{s}"),
        _ => "settings".into(),
    };
    show_shell(&app, &view)
}

#[tauri::command]
pub fn open_in_browser(app: AppHandle) -> Result<(), String> {
    let url = app.state::<AppState>().settings.get().backend_url();
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Open a web page (answer sources) in the default browser: http(s) only.
#[tauri::command]
pub fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    let u = url::Url::parse(&url).map_err(|_| "invalid link".to_string())?;
    if u.scheme() != "http" && u.scheme() != "https" {
        return Err("only web links can be opened".into());
    }
    app.opener().open_url(u.as_str(), None::<&str>).map_err(|e| e.to_string())
}

/// Open one of a few known pages in the default browser.
#[tauri::command]
pub fn open_url(app: AppHandle, target: String) -> Result<(), String> {
    let url = match target.as_str() {
        "ollama_download" => ollama::DOWNLOAD_URL,
        "docker_download" => "https://docs.docker.com/get-started/get-docker/",
        _ => return Err("unknown link".into()),
    };
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Open the OS privacy settings for the microphone or screen / system audio recording.
#[tauri::command]
pub fn open_system_settings(app: AppHandle, pane: String) -> Result<(), String> {
    let url = if cfg!(target_os = "macos") {
        match pane.as_str() {
            "microphone" => "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
            "screen" => "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
            _ => return Err("unknown pane".into()),
        }
    } else if cfg!(windows) {
        match pane.as_str() {
            "microphone" => "ms-settings:privacy-microphone",
            "screen" => return Ok(()),
            _ => return Err("unknown pane".into()),
        }
    } else {
        return Ok(());
    };
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Open the microphone for a moment: on macOS this shows the permission prompt the first time.
#[tauri::command]
pub async fn request_microphone() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(|| {
        use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
        let host = cpal::default_host();
        let Some(dev) = host.default_input_device() else { return Ok(false) };
        let cfg = dev.default_input_config().map_err(|e| e.to_string())?;
        let stream = dev
            .build_input_stream_raw(&cfg.config(), cfg.sample_format(), |_d, _| {}, |e| log::warn!("mic check: {e}"), None)
            .map_err(|e| e.to_string())?;
        stream.play().map_err(|e| e.to_string())?;
        std::thread::sleep(Duration::from_millis(400));
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct BackendInfo {
    pub auth: Option<Value>,
    pub settings: Option<Value>,
    pub settings_error: Option<String>,
    pub config: Option<Value>,
}

#[tauri::command]
pub async fn backend_info(state: State<'_, AppState>) -> Result<BackendInfo, String> {
    let api = Api::new(state.http.clone(), &state.settings.get());
    let (auth, settings, config) = tokio::join!(api.get("/api/auth/status"), api.get("/api/settings"), api.get("/api/config"));
    Ok(BackendInfo { auth: auth.ok(), settings_error: settings.as_ref().err().cloned(), settings: settings.ok(), config: config.ok() })
}

/// Generic backend call for the bundled pages (setup endpoints, settings). Paths under /api only.
#[tauri::command]
pub async fn api_request(state: State<'_, AppState>, method: String, path: String, body: Option<Value>) -> Result<Value, String> {
    api::check_ui_path(&path)?;
    let api = Api::new(state.http.clone(), &state.settings.get());
    let body = body.unwrap_or(Value::Null);
    match method.to_ascii_uppercase().as_str() {
        "GET" => api.get(&path).await,
        "POST" => api.post_with_timeout(&path, &body, Duration::from_secs(60)).await,
        "PUT" => api.put(&path, &body).await,
        "DELETE" => api.delete(&path).await,
        _ => Err("unsupported method".into()),
    }
}

#[tauri::command]
pub async fn list_audio_devices(state: State<'_, AppState>) -> Result<audio::AudioDevices, String> {
    let s = state.settings.get();
    let mut d = tauri::async_runtime::spawn_blocking(audio::list_devices).await.map_err(|e| e.to_string())?;
    d.selected_input = s.input_device.clone();
    d.selected_output = s.output_device.clone();
    Ok(d)
}

#[tauri::command]
pub fn set_audio_devices(
    state: State<'_, AppState>,
    input: Option<String>,
    output: Option<String>,
    system_audio: Option<bool>,
) -> Result<Settings, String> {
    state.settings.update(|s| {
        s.input_device = input;
        s.output_device = output;
        if let Some(v) = system_audio {
            s.capture_system_audio = v;
        }
    })
}

#[derive(Serialize)]
pub struct OllamaInfo {
    pub status: health::OllamaStatus,
    pub installed: bool,
    pub binary: Option<String>,
    pub download_url: &'static str,
    pub model: String,
    pub model_present: bool,
}

#[tauri::command]
pub async fn ollama_models(state: State<'_, AppState>) -> Result<OllamaInfo, String> {
    let s = state.settings.get();
    let status = health::check_ollama(&state.http, &s.ollama_base()).await;
    let binary = ollama::find_binary();
    Ok(OllamaInfo {
        model_present: health::has_model(&status.models, &s.ollama_model),
        status,
        installed: binary.is_some(),
        binary: binary.map(|b| b.display().to_string()),
        download_url: ollama::DOWNLOAD_URL,
        model: s.ollama_model,
    })
}

#[tauri::command]
pub async fn ollama_pull(app: AppHandle, name: String) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() || name.len() > 200 || name.chars().any(|c| c.is_whitespace()) {
        return Err("invalid model name".into());
    }
    let base = app.state::<AppState>().settings.get().ollama_base();
    let emitter = app.clone();
    let result = ollama::pull(&base, &name, |p| {
        let _ = emitter.emit(PULL_EVENT, &p);
    })
    .await;
    if let Err(e) = &result {
        let _ = app.emit(
            PULL_EVENT,
            ollama::PullProgress { name: name.clone(), status: "error".into(), error: Some(e.clone()), ..Default::default() },
        );
    }
    refresh_status(&app).await;
    result
}

#[derive(Serialize)]
pub struct Paths {
    pub settings_file: String,
    pub data_dir: String,
    pub log_dir: String,
    pub dashboard_dist: Option<String>,
    pub browser: Option<String>,
    pub docker_available: bool,
    pub llama_server: Option<String>,
    pub piper: Option<String>,
}

#[tauri::command]
pub fn get_paths(app: AppHandle) -> Paths {
    let state = app.state::<AppState>();
    let s = state.settings.get();
    let p = sidecar::resolve_paths(&app, &s);
    Paths {
        settings_file: state.settings.path().display().to_string(),
        data_dir: p.data_dir.display().to_string(),
        log_dir: p.log_dir.display().to_string(),
        dashboard_dist: p.dashboard_dist.map(|d| d.display().to_string()),
        browser: sidecar::detect_browser().map(|b| b.display().to_string()),
        docker_available: docker::docker_available(),
        llama_server: sidecar::bundled_binary(sidecar::LLAMA_SERVER_NAME).map(|b| b.display().to_string()),
        piper: sidecar::bundled_binary(sidecar::PIPER_NAME).map(|b| b.display().to_string()),
    }
}

/// Reveal a known folder (data, logs, call reports) in the file manager.
#[tauri::command]
pub fn open_path(app: AppHandle, which: String) -> Result<(), String> {
    let s = app.state::<AppState>().settings.get();
    let p = sidecar::resolve_paths(&app, &s);
    let dir = match which.as_str() {
        "data" => p.data_dir,
        "logs" => p.log_dir,
        "call-reports" => p.data_dir.join("call-reports"),
        _ => return Err("unknown folder".into()),
    };
    std::fs::create_dir_all(&dir).ok();
    app.opener().open_path(dir.display().to_string(), None::<&str>).map_err(|e| e.to_string())
}

// ------------------------------------------------------------------------------ system & setup

#[derive(Serialize)]
pub struct SystemInfo {
    pub os: &'static str,
    pub arch: &'static str,
    pub total_memory_bytes: u64,
    /// "standard" (12 GB+) or "light"
    pub recommended_profile: &'static str,
    pub version: String,
}

pub fn recommend_profile(total_memory_bytes: u64) -> &'static str {
    // Standard needs about 6 GB of free memory during a meeting; with less than 12 GB installed
    // (an 8 GB laptop with a browser and a call open) the light profile stays responsive.
    if total_memory_bytes >= 12 * 1024 * 1024 * 1024 - 512 * 1024 * 1024 {
        "standard"
    } else {
        "light"
    }
}

#[tauri::command]
pub async fn system_info(app: AppHandle) -> SystemInfo {
    let mem = tauri::async_runtime::spawn_blocking(crate::detect::process::total_memory_bytes).await.unwrap_or(0);
    SystemInfo {
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        total_memory_bytes: mem,
        recommended_profile: recommend_profile(mem),
        version: app.package_info().version.to_string(),
    }
}

#[tauri::command]
pub fn onboarding_set_step(state: State<'_, AppState>, step: String, profile: Option<String>, setup_started: Option<bool>) -> Result<(), String> {
    state
        .settings
        .update(|s| {
            s.onboarding_step = Some(step);
            if let Some(p) = profile {
                s.setup_profile = Some(p);
            }
            if let Some(v) = setup_started {
                s.setup_started = v;
            }
        })
        .map(|_| ())
}

/// Finish onboarding: remember it, apply the choices, show the companion, close the window.
#[tauri::command]
pub async fn onboarding_finish(app: AppHandle, launch_at_login: bool, show_companion: bool) -> Result<(), String> {
    app.state::<AppState>().settings.update(|s| {
        s.onboarding_done = true;
        s.onboarding_step = None;
    })?;
    set_autostart(&app, launch_at_login);
    let _ = companion::update_settings(&app, json!({ "launch_at_login": launch_at_login, "show_companion": show_companion })).await;
    if let Some(w) = app.get_webview_window(ONBOARDING_WINDOW) {
        let _ = w.close();
    }
    companion::set_visible(&app, show_companion);
    companion::toast(&app, "info", "I'm here. I'll ask before I join a call.", 8);
    Ok(())
}

#[tauri::command]
pub fn show_onboarding_window(app: AppHandle) {
    show_onboarding(&app)
}

// --------------------------------------------------------------------------- companion commands

#[tauri::command]
pub fn companion_state(app: AppHandle) -> companion::Snapshot {
    companion::snapshot(&app)
}

#[tauri::command]
pub fn companion_set_mode(app: AppHandle, mode: Mode) {
    companion::set_mode(&app, mode);
    if mode == Mode::Idle {
        companion::settle(&app);
    }
}

#[tauri::command]
pub fn companion_drag_start(app: AppHandle) {
    app.state::<AppState>().companion.dragging.store(true, std::sync::atomic::Ordering::SeqCst);
}

#[tauri::command]
pub fn companion_drag_end(app: AppHandle) {
    if app.state::<AppState>().companion.dragging.load(std::sync::atomic::Ordering::SeqCst) {
        companion::snap_after_drag(&app);
    }
}

#[tauri::command]
pub async fn companion_respond(app: AppHandle, id: String, action: String, snooze_minutes: Option<u32>) -> Result<Value, String> {
    if !matches!(action.as_str(), "join" | "decline" | "always_app" | "never_app" | "snooze") {
        return Err("unknown action".into());
    }
    companion::respond(&app, &id, &action, snooze_minutes).await
}

/// Answer a web-search approval from the bubble: once | meeting | always | deny.
#[tauri::command]
pub async fn companion_tool_approval(app: AppHandle, id: String, decision: String) -> Result<Value, String> {
    companion::answer_approval(&app, &id, &decision).await
}

#[tauri::command]
pub async fn companion_leave(app: AppHandle) {
    companion::leave(&app).await
}

#[derive(Serialize)]
pub struct UpdateInfo {
    pub current_version: String,
    pub enabled: bool,
    pub reason: Option<String>,
    pub ready_version: Option<String>,
    pub auto_update: bool,
}

/// v4: Settings > About: the version, whether this build updates itself, a downloaded update.
#[tauri::command]
pub fn update_info(state: State<'_, AppState>) -> UpdateInfo {
    let c = crate::updater::config();
    UpdateInfo {
        current_version: env!("CARGO_PKG_VERSION").to_string(),
        enabled: c.enabled,
        reason: c.reason,
        ready_version: crate::updater::ready_version(),
        auto_update: state.settings.get().auto_update,
    }
}

/// "Check for updates": the new version, or None when Lumi is up to date.
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<Option<String>, String> {
    crate::updater::check_now(&app).await
}

/// "Restart" on "Update ready": install the downloaded update and start it.
#[tauri::command]
pub fn update_restart(app: AppHandle) -> Result<(), String> {
    crate::updater::install_and_restart(&app)
}

/// v4: "Rejoin" after Lumi stopped listening or left.
#[tauri::command]
pub async fn companion_rejoin(app: AppHandle) -> Result<(), String> {
    companion::rejoin(&app).await
}

/// v4 (macOS): open System Settings > Privacy & Security > Screen & System Audio Recording, after
/// asking macOS once (its own prompt adds Lumi to that list).
#[tauri::command]
pub fn companion_screen_permission(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        if crate::capture::sck::request_permission() {
            companion::clear_screen_permission(&app);
            return Ok(());
        }
    }
    open_system_settings(app, "screen".into())
}

#[tauri::command]
pub async fn companion_pause(app: AppHandle, kind: String) -> Result<(), String> {
    companion::pause(&app, &kind).await
}

#[tauri::command]
pub async fn companion_get_settings(app: AppHandle) -> crate::settings::CompanionSettings {
    companion::refresh_settings(&app).await;
    app.state::<AppState>().settings.get().companion
}

#[tauri::command]
pub async fn companion_update_settings(app: AppHandle, patch: Value) -> Result<crate::settings::CompanionSettings, String> {
    if !patch.is_object() {
        return Err("expected an object".into());
    }
    companion::update_settings(&app, patch).await
}

#[tauri::command]
pub async fn companion_set_visible(app: AppHandle, visible: bool) -> Result<(), String> {
    companion::set_visible(&app, visible);
    companion::update_settings(&app, json!({ "show_companion": visible })).await.map(|_| ())
}

#[tauri::command]
pub async fn companion_ask(app: AppHandle, question: String) -> Result<Value, String> {
    companion::ask(&app, question).await
}

#[tauri::command]
pub fn companion_dismiss_toast(app: AppHandle) {
    companion::dismiss_toast(&app)
}

#[tauri::command]
pub fn set_voice_muted(app: AppHandle, muted: bool) -> Result<(), String> {
    app.state::<AppState>().settings.update(|s| s.voice_muted = muted)?;
    companion::emit(&app);
    Ok(())
}

/// Right-click menu of the orb.
#[tauri::command]
pub fn companion_context_menu(app: AppHandle) -> Result<(), String> {
    let w = app.get_webview_window(companion::WINDOW).ok_or("no companion")?;
    let snap = companion::snapshot(&app);
    let e = |e: tauri::Error| e.to_string();
    let pause = SubmenuBuilder::with_id(&app, "c-pause", "Pause")
        .item(&MenuItemBuilder::with_id("pause:hour", "For 1 hour").build(&app).map_err(e)?)
        .item(&MenuItemBuilder::with_id("pause:tomorrow", "Until tomorrow").build(&app).map_err(e)?)
        .item(&MenuItemBuilder::with_id("pause:indefinite", "Until I resume").build(&app).map_err(e)?)
        .separator()
        .item(
            &MenuItemBuilder::with_id("pause:resume", "Resume")
                .enabled(snap.status == "paused" && snap.companion.join_policy != "never")
                .build(&app)
                .map_err(e)?,
        )
        .build()
        .map_err(e)?;
    let menu = MenuBuilder::new(&app)
        .item(&MenuItemBuilder::with_id("open", "Open Lumi").build(&app).map_err(e)?)
        .item(&MenuItemBuilder::with_id("meeting_page", "Open meeting page").enabled(snap.meeting.is_some()).build(&app).map_err(e)?)
        .item(&MenuItemBuilder::with_id("ask_page", "Ask your meetings").build(&app).map_err(e)?)
        .item(&MenuItemBuilder::with_id("leave", "Leave meeting").enabled(snap.meeting.is_some()).build(&app).map_err(e)?)
        .item(&pause)
        .item(&MenuItemBuilder::with_id("settings", "Settings\u{2026}").build(&app).map_err(e)?)
        .item(&PredefinedMenuItem::separator(&app).map_err(e)?)
        .item(&MenuItemBuilder::with_id("show", "Hide companion").build(&app).map_err(e)?)
        .item(&MenuItemBuilder::with_id("quit", "Quit Lumi").build(&app).map_err(e)?)
        .build()
        .map_err(e)?;
    // the app-wide menu handler (tray.rs) handles the same ids
    w.popup_menu(&menu).map_err(e)
}

/// Open-source notices shown in Settings > About.
#[derive(Serialize)]
pub struct Licence {
    pub name: &'static str,
    pub what: &'static str,
    pub licence: &'static str,
    pub url: &'static str,
}

#[tauri::command]
pub fn licences() -> Vec<Licence> {
    vec![
        Licence { name: "Lumi", what: "this app and its engine", licence: "Apache-2.0", url: "https://github.com/meetmind-ai/meetmind-ai" },
        Licence { name: "Tauri", what: "desktop shell", licence: "MIT or Apache-2.0", url: "https://tauri.app" },
        Licence { name: "llama.cpp (llama-server)", what: "runs the language model", licence: "MIT", url: "https://github.com/ggml-org/llama.cpp" },
        Licence { name: "Qwen3 4B (Q4_K_M) / Qwen3 1.7B (Q8_0), GGUF", what: "language model (Standard / Light)", licence: "Apache-2.0", url: "https://huggingface.co/Qwen" },
        Licence { name: "Whisper small / base (faster-whisper, CTranslate2)", what: "speech recognition", licence: "MIT", url: "https://github.com/SYSTRAN/faster-whisper" },
        Licence { name: "nomic-embed-text", what: "search memory (embeddings)", licence: "Apache-2.0", url: "https://huggingface.co/nomic-ai" },
        Licence { name: "Silero VAD", what: "voice activity detection", licence: "MIT", url: "https://github.com/snakers4/silero-vad" },
        Licence { name: "Piper", what: "Lumi's voice (text to speech)", licence: "MIT", url: "https://github.com/rhasspy/piper" },
        Licence { name: "espeak-ng", what: "pronunciation data used by Piper, shipped as a separate program", licence: "GPL-3.0-or-later", url: "https://github.com/espeak-ng/espeak-ng" },
        Licence { name: "Piper voice en_US-ljspeech-medium", what: "voice", licence: "Public domain (LJ Speech)", url: "https://huggingface.co/rhasspy/piper-voices" },
        Licence { name: "FastAPI, Uvicorn, SQLAlchemy", what: "engine", licence: "MIT / BSD-3-Clause", url: "https://fastapi.tiangolo.com" },
        Licence { name: "cpal, sysinfo, tokio, tungstenite, x11rb, chrono", what: "audio, meeting detection, networking", licence: "MIT or Apache-2.0", url: "https://crates.io" },
        Licence { name: "notify-rust, zbus", what: "notifications (Linux)", licence: "MIT or Apache-2.0", url: "https://crates.io" },
        Licence { name: "libloading", what: "audio (Linux)", licence: "ISC", url: "https://crates.io/crates/libloading" },
        Licence { name: "Inter, JetBrains Mono", what: "fonts", licence: "SIL Open Font License 1.1", url: "https://rsms.me/inter" },
        Licence { name: "DuckDuckGo, Wikipedia", what: "public sources queried by web search (search words only)", licence: "service terms", url: "https://duckduckgo.com" },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ram_recommendation() {
        const GB: u64 = 1024 * 1024 * 1024;
        assert_eq!(recommend_profile(8 * GB), "light");
        assert_eq!(recommend_profile(16 * GB), "standard");
        // 12 GB machines report a little less than 12 GiB
        assert_eq!(recommend_profile(12 * GB - 300 * 1024 * 1024), "standard");
        assert_eq!(recommend_profile(0), "light");
    }

    #[test]
    fn dashboard_token_injection() {
        let js = dashboard_token_script("abc\"');x");
        assert!(js.contains(r#"var t="abc\"');x";"#), "{js}");
        assert!(js.contains("localStorage.setItem('lumi.token',t)"));
        let u = url::Url::parse("http://127.0.0.1:8000/meetings/1").unwrap();
        assert!(same_origin(&u, "http://127.0.0.1:8000"));
        assert!(!same_origin(&u, "http://127.0.0.1:8001"));
        assert!(!same_origin(&url::Url::parse("tauri://localhost/index.html").unwrap(), "http://127.0.0.1:8000"));
    }

    #[test]
    fn dashboard_pages() {
        assert_eq!(dashboard_page("meeting", Some("m_123")).unwrap(), "meetings/m_123");
        assert_eq!(dashboard_page("meeting", Some("a/b?c")).unwrap(), "meetings/a%2Fb%3Fc");
        assert!(dashboard_page("meeting", None).is_err());
        assert!(dashboard_page("meeting", Some(" ")).is_err());
        assert_eq!(dashboard_page("ask", None).unwrap(), "ask");
        assert!(dashboard_page("settings/../x", None).is_err());
    }

    #[test]
    fn licences_name_the_models_only_here() {
        let l = licences();
        assert!(l.iter().any(|x| x.name.contains("Qwen3")));
        assert!(l.iter().any(|x| x.licence.starts_with("GPL") && x.name == "espeak-ng"));
    }
}
