//! Tauri commands used by the shell UI and the tray.

use crate::settings::{BackendMode, Settings};
use crate::{audio, docker, health, ollama, refresh_status, sidecar, AppState, ServicesStatus, MAIN_WINDOW};
use serde::Serialize;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

pub const PULL_EVENT: &str = "model-pull";

pub fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MAIN_WINDOW) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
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
        .map(|u| u.scheme() == base.scheme() && u.host_str() == base.host_str() && u.port() == base.port())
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

pub async fn start_services_inner(app: &AppHandle) -> Result<String, String> {
    let state = app.state::<AppState>();
    let s = state.settings.get();
    let mut notes: Vec<String> = Vec::new();

    // Ollama first: the backend checks it at start.
    let ol = health::check_ollama(&state.http, &s.ollama_base()).await;
    if !ol.up && s.manage_ollama && ollama::local_bind(&s.ollama_url).is_some() {
        if ollama::find_binary().is_some() {
            let log_dir = sidecar::resolve_paths(app, &s).log_dir;
            match state.ollama.start(&s.ollama_url, &log_dir) {
                Ok(pid) => notes.push(format!("started ollama (pid {pid})")),
                Err(e) => notes.push(e),
            }
        } else {
            notes.push("Ollama is not installed".into());
        }
    }

    match s.backend_mode {
        BackendMode::Sidecar => {
            let already = health::check_backend(&state.http, &s.backend_url()).await;
            if already.up {
                state.sidecar.mark_external();
                notes.push(format!("a backend is already running at {}", s.backend_url()));
            } else if !state.sidecar.is_desired() && sidecar::port_in_use(s.backend_port) {
                return Err(format!(
                    "Port {} is used by another program. Choose another backend port in Settings.",
                    s.backend_port
                ));
            } else {
                state.sidecar.start(app, &s)?;
                notes.push("backend starting".into());
            }
        }
        BackendMode::Docker => {
            let dir = PathBuf::from(s.docker_compose_dir.clone().unwrap_or_default());
            let out = tauri::async_runtime::spawn_blocking(move || docker::run(&dir, "up"))
                .await
                .map_err(|e| e.to_string())??;
            notes.push(format!("docker compose up: {}", out.trim()));
        }
        BackendMode::External => notes.push(format!("using the backend at {}", s.backend_url())),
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
    let mut msg = String::from("services stopped");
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
    let saved = state.settings.set(settings)?;
    if before.autostart != saved.autostart {
        use tauri_plugin_autostart::ManagerExt;
        let al = app.autolaunch();
        let r = if saved.autostart { al.enable() } else { al.disable() };
        r.map_err(|e| format!("settings saved, but the login item could not be changed: {e}"))?;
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

#[tauri::command]
pub fn open_in_browser(app: AppHandle) -> Result<(), String> {
    let url = app.state::<AppState>().settings.get().backend_url();
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Open one of a few known external pages in the default browser.
#[tauri::command]
pub fn open_url(app: AppHandle, target: String) -> Result<(), String> {
    let url = match target.as_str() {
        "ollama_download" => ollama::DOWNLOAD_URL,
        "docker_download" => "https://docs.docker.com/get-started/get-docker/",
        _ => return Err("unknown link".into()),
    };
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct BackendInfo {
    /// `GET /api/auth/status`; `None` when unavailable.
    pub auth: Option<serde_json::Value>,
    /// `GET /api/settings`; `None` when unavailable or protected.
    pub settings: Option<serde_json::Value>,
    pub settings_error: Option<String>,
    /// `GET /api/config` (older backends).
    pub config: Option<serde_json::Value>,
}

async fn get_json(client: &reqwest::Client, url: String) -> Result<serde_json::Value, String> {
    let r = client.get(url).send().await.map_err(|e| health::short_error(&e))?;
    let code = r.status().as_u16();
    if !(200..300).contains(&code) {
        return Err(format!("HTTP {code}"));
    }
    r.json().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn backend_info(state: State<'_, AppState>) -> Result<BackendInfo, String> {
    let base = state.settings.get().backend_url();
    let (auth, settings, config) = tokio::join!(
        get_json(&state.http, format!("{base}/api/auth/status")),
        get_json(&state.http, format!("{base}/api/settings")),
        get_json(&state.http, format!("{base}/api/config")),
    );
    Ok(BackendInfo {
        auth: auth.ok(),
        settings_error: settings.as_ref().err().cloned(),
        settings: settings.ok(),
        config: config.ok(),
    })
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
) -> Result<Settings, String> {
    state.settings.update(|s| {
        s.input_device = input;
        s.output_device = output;
    })
}

#[derive(Serialize)]
pub struct OllamaInfo {
    pub status: health::OllamaStatus,
    pub installed: bool,
    pub binary: Option<String>,
    pub models_dir: String,
    pub total_size_human: String,
    pub download_url: &'static str,
    pub default_model: String,
    pub default_model_present: bool,
}

#[tauri::command]
pub async fn ollama_models(state: State<'_, AppState>) -> Result<OllamaInfo, String> {
    let s = state.settings.get();
    let status = health::check_ollama(&state.http, &s.ollama_base()).await;
    let binary = ollama::find_binary();
    Ok(OllamaInfo {
        total_size_human: health::human_bytes(status.total_size),
        default_model_present: health::has_model(&status.models, &s.default_model),
        status,
        installed: binary.is_some(),
        binary: binary.map(|b| b.display().to_string()),
        models_dir: ollama::models_dir().display().to_string(),
        download_url: ollama::DOWNLOAD_URL,
        default_model: s.default_model,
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

#[tauri::command]
pub async fn ollama_start(app: AppHandle) -> Result<String, String> {
    let state = app.state::<AppState>();
    let s = state.settings.get();
    let log_dir = sidecar::resolve_paths(&app, &s).log_dir;
    let pid = state.ollama.start(&s.ollama_url, &log_dir)?;
    tokio::time::sleep(Duration::from_millis(800)).await;
    refresh_status(&app).await;
    Ok(format!("ollama serve started (pid {pid})"))
}

#[derive(Serialize)]
pub struct Paths {
    pub settings_file: String,
    pub data_dir: String,
    pub log_dir: String,
    pub dashboard_dist: Option<String>,
    pub ollama_models_dir: String,
    pub browser: Option<String>,
    pub docker_available: bool,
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
        ollama_models_dir: ollama::models_dir().display().to_string(),
        browser: sidecar::detect_browser().map(|b| b.display().to_string()),
        docker_available: docker::docker_available(),
    }
}

/// Reveal a known folder (data, logs) in the file manager.
#[tauri::command]
pub fn open_path(app: AppHandle, which: String) -> Result<(), String> {
    let s = app.state::<AppState>().settings.get();
    let p = sidecar::resolve_paths(&app, &s);
    let dir = match which.as_str() {
        "data" => p.data_dir,
        "logs" => p.log_dir,
        "models" => ollama::models_dir(),
        _ => return Err("unknown folder".into()),
    };
    std::fs::create_dir_all(&dir).ok();
    app.opener().open_path(dir.display().to_string(), None::<&str>).map_err(|e| e.to_string())
}
