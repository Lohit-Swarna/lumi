//! The bundled backend (`lumi-api` sidecar): command construction and a supervisor that
//! restarts it with exponential backoff when it crashes.

use crate::settings::{LlmRuntime, SearchBackend, Settings};
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

pub const SIDECAR_NAME: &str = "lumi-api";
/// Bundled language-model server (llama.cpp's `llama-server`, an `externalBin`).
pub const LLAMA_SERVER_NAME: &str = "llama-server";
/// Bundled text-to-speech program (Piper), optional.
pub const PIPER_NAME: &str = "piper";
/// A run longer than this counts as healthy and resets the backoff.
const STABLE_AFTER: Duration = Duration::from_secs(60);
const LOG_ROTATE_BYTES: u64 = 5 * 1024 * 1024;

/// Program arguments and environment for one sidecar launch.
#[derive(Debug, Clone, PartialEq)]
pub struct SidecarSpec {
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
    pub cwd: PathBuf,
}

pub struct SpecInputs<'a> {
    pub settings: &'a Settings,
    pub data_dir: &'a Path,
    pub dashboard_dist: Option<&'a Path>,
    pub browser: Option<&'a Path>,
    pub parent_pid: u32,
    /// bundled `llama-server`, when present next to the app executable
    pub llama_server: Option<&'a Path>,
    /// its shared libraries (resources/llama)
    pub llama_lib_dir: Option<&'a Path>,
    /// bundled `piper`, when present
    pub piper: Option<&'a Path>,
    /// v4: the local engine tokens (`engine_link`): full access and extension-only
    pub tokens: Option<&'a crate::engine_link::LocalTokens>,
}

/// Build the command line and `MA_*` environment of the sidecar.
pub fn build_spec(i: &SpecInputs) -> SidecarSpec {
    let port = i.settings.backend_port;
    let mut env = BTreeMap::new();
    env.insert("MA_HOST".into(), "127.0.0.1".into());
    env.insert("MA_PORT".into(), port.to_string());
    env.insert("MA_DATA_DIR".into(), i.data_dir.display().to_string());
    env.insert("MA_BROWSER_PROFILE_DIR".into(), i.data_dir.join("browser-profiles").display().to_string());
    env.insert("MA_PUBLIC_BASE_URL".into(), format!("http://127.0.0.1:{port}"));
    // One-download desktop mode: the backend runs the model itself, downloads models on first
    // launch (POST /api/setup/install) and uses the built-in web search.
    env.insert("MA_DESKTOP".into(), "1".into());
    env.insert("MA_DESKTOP_PARENT_PID".into(), i.parent_pid.to_string());
    // The shell plugin keeps a pipe on the sidecar's stdin; EOF there means this app is gone.
    env.insert("MA_DESKTOP_WATCH_STDIN".into(), "1".into());
    env.insert("PYTHONUNBUFFERED".into(), "1".into());
    // crash reports name the app's version (services/api/app/support/crash.py)
    env.insert("LUMI_APP_VERSION".into(), env!("CARGO_PKG_VERSION").into());
    match i.settings.llm_runtime {
        LlmRuntime::Builtin => {
            set_default(&mut env, "MA_LLM_BACKEND", "llamacpp".into());
            if let Some(p) = i.llama_server {
                set_default(&mut env, "MA_LLAMA_SERVER_BINARY", p.display().to_string());
            }
            if let Some(p) = i.llama_lib_dir {
                set_default(&mut env, "MA_LLAMA_LIB_DIR", p.display().to_string());
            }
        }
        LlmRuntime::Ollama => {
            env.insert("MA_LLM_BACKEND".into(), "ollama".into());
            env.insert("MA_OLLAMA_URL".into(), i.settings.ollama_base());
            env.insert("MA_OLLAMA_MODEL".into(), i.settings.ollama_model.clone());
        }
    }
    match i.settings.search_backend {
        SearchBackend::Builtin => {
            set_default(&mut env, "MA_SEARCH_BACKEND", "builtin".into());
        }
        SearchBackend::Searxng => {
            env.insert("MA_SEARCH_BACKEND".into(), "searxng".into());
            env.insert("MA_SEARXNG_URL".into(), i.settings.searxng_url.trim_end_matches('/').to_string());
        }
    }
    if let Some(p) = i.piper {
        set_default(&mut env, "MA_PIPER_BINARY", p.display().to_string());
    }
    // v4: the engine only answers callers that hold a token: this app and the dashboard it shows
    // (full token), the browser extension (extension token, handed over by native messaging).
    // An MA_API_TOKEN set by the user (environment or extra variables) wins, as before.
    if let Some(t) = i.tokens {
        set_default(&mut env, "MA_API_TOKEN", t.api_token.clone());
        set_default(&mut env, "MA_EXTENSION_TOKEN", t.extension_token.clone());
    }
    if let Some(dist) = i.dashboard_dist {
        env.insert("MA_FRONTEND_DIST".into(), dist.display().to_string());
    }
    // The participant bot drives the user's own Chrome/Edge; Playwright's browser is not bundled.
    // A value set by the user (environment or extra_env) wins.
    if let Some(b) = i.browser {
        if std::env::var_os("MA_BROWSER_EXECUTABLE").is_none() {
            env.insert("MA_BROWSER_EXECUTABLE".into(), b.display().to_string());
        }
    }
    for (k, v) in &i.settings.extra_env {
        env.insert(k.clone(), v.clone());
    }
    SidecarSpec {
        args: vec!["--host".into(), "127.0.0.1".into(), "--port".into(), port.to_string()],
        env,
        cwd: i.data_dir.to_path_buf(),
    }
}

/// Insert unless the variable is already set in the app's own environment (which the sidecar
/// inherits), so a user's explicit MA_* setting wins.
fn set_default(env: &mut BTreeMap<String, String>, key: &str, value: String) {
    if std::env::var_os(key).is_none() {
        env.insert(key.into(), value);
    }
}

/// A sidecar program shipped next to the app executable (Tauri copies `externalBin` files there
/// without the target-triple suffix). Placeholders (scripts written when the real binary could not
/// be fetched at build time) are ignored.
pub fn bundled_binary(name: &str) -> Option<PathBuf> {
    let dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    let file = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    let p = dir.join(file);
    if !p.is_file() || is_placeholder(&p) {
        return None;
    }
    Some(p)
}

/// Programs and libraries shipped with the app.
#[derive(Debug, Default, Clone)]
pub struct Bundled {
    pub llama_server: Option<PathBuf>,
    pub llama_lib_dir: Option<PathBuf>,
    pub piper: Option<PathBuf>,
}

pub fn resolve_bundled(app: &AppHandle) -> Bundled {
    let res = app.path().resource_dir().ok();
    let exe = if cfg!(windows) { ".exe" } else { "" };
    let llama_lib_dir = res.as_ref().map(|r| r.join("llama")).filter(|d| d.is_dir());
    let piper = bundled_binary(PIPER_NAME).or_else(|| {
        res.as_ref().map(|r| r.join("piper").join(format!("piper{exe}"))).filter(|p| p.is_file() && !is_placeholder(p))
    });
    Bundled { llama_server: bundled_binary(LLAMA_SERVER_NAME), llama_lib_dir, piper }
}

/// Placeholder sidecars start with this marker line.
pub const PLACEHOLDER_MARKER: &[u8] = b"LUMI-PLACEHOLDER-SIDECAR";

pub fn is_placeholder(p: &Path) -> bool {
    use std::io::Read;
    let mut buf = [0u8; 64];
    let n = fs::File::open(p).and_then(|mut f| f.read(&mut buf)).unwrap_or(0);
    buf[..n].windows(PLACEHOLDER_MARKER.len()).any(|w| w == PLACEHOLDER_MARKER)
}

/// 1 s, 2 s, 4 s ... capped at 60 s.
pub fn backoff_delay(attempt: u32) -> Duration {
    let secs = 1u64 << attempt.saturating_sub(1).min(6);
    Duration::from_secs(secs.min(60))
}

/// Well-known install locations of Chrome / Edge / Chromium.
pub fn browser_candidates() -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "macos")]
    {
        for app in [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        ] {
            v.push(PathBuf::from(app));
            if let Some(home) = std::env::var_os("HOME") {
                v.push(PathBuf::from(home).join(app.trim_start_matches('/')));
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        for var in ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"] {
            if let Some(base) = std::env::var_os(var) {
                let base = PathBuf::from(base);
                v.push(base.join("Google").join("Chrome").join("Application").join("chrome.exe"));
                v.push(base.join("Microsoft").join("Edge").join("Application").join("msedge.exe"));
            }
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        for name in ["google-chrome-stable", "google-chrome", "microsoft-edge-stable", "microsoft-edge", "chromium", "chromium-browser"] {
            if let Ok(p) = which::which(name) {
                v.push(p);
            }
        }
        v.push(PathBuf::from("/opt/google/chrome/chrome"));
        v.push(PathBuf::from("/opt/microsoft/msedge/msedge"));
    }
    v
}

pub fn detect_browser() -> Option<PathBuf> {
    browser_candidates().into_iter().find(|p| p.is_file())
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SidecarState {
    Stopped,
    Starting,
    Running,
    Restarting,
    /// A backend was already answering on the port, so none was started.
    External,
    Failed,
}

#[derive(Serialize, Clone, Debug)]
pub struct SidecarInfo {
    pub state: SidecarState,
    pub pid: Option<u32>,
    pub restarts: u32,
    pub last_error: Option<String>,
    pub log_file: Option<String>,
}

struct Inner {
    child: Option<CommandChild>,
    desired: bool,
    generation: u64,
    restarts: u32,
    started_at: Option<Instant>,
    state: SidecarState,
    last_error: Option<String>,
    log_file: Option<PathBuf>,
}

#[derive(Clone)]
pub struct Sidecar {
    inner: Arc<Mutex<Inner>>,
}

impl Default for Sidecar {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(Inner {
                child: None,
                desired: false,
                generation: 0,
                restarts: 0,
                started_at: None,
                state: SidecarState::Stopped,
                last_error: None,
                log_file: None,
            })),
        }
    }
}

/// Paths the sidecar needs, resolved from the Tauri app.
pub struct AppPaths {
    pub data_dir: PathBuf,
    pub log_dir: PathBuf,
    pub dashboard_dist: Option<PathBuf>,
}

pub fn resolve_paths(app: &AppHandle, settings: &Settings) -> AppPaths {
    let data_dir = settings
        .data_dir
        .as_ref()
        .map(PathBuf::from)
        .unwrap_or_else(|| app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from(".")).join("data"));
    let log_dir = app.path().app_log_dir().unwrap_or_else(|_| data_dir.join("logs"));
    let dashboard_dist = app
        .path()
        .resource_dir()
        .ok()
        .map(|r| r.join("dashboard"))
        .filter(|d| d.join("index.html").is_file());
    AppPaths { data_dir, log_dir, dashboard_dist }
}

impl Sidecar {
    pub fn info(&self) -> SidecarInfo {
        let g = self.inner.lock().unwrap();
        SidecarInfo {
            state: g.state,
            pid: g.child.as_ref().map(|c| c.pid()),
            restarts: g.restarts,
            last_error: g.last_error.clone(),
            log_file: g.log_file.as_ref().map(|p| p.display().to_string()),
        }
    }

    pub fn is_desired(&self) -> bool {
        self.inner.lock().unwrap().desired
    }

    pub fn mark_running(&self) {
        let mut g = self.inner.lock().unwrap();
        if g.desired && matches!(g.state, SidecarState::Starting | SidecarState::Restarting) && g.child.is_some() {
            g.state = SidecarState::Running;
        }
    }

    pub fn mark_external(&self) {
        let mut g = self.inner.lock().unwrap();
        if g.child.is_none() {
            g.state = SidecarState::External;
            g.last_error = None;
        }
    }

    /// Start the sidecar (no-op if it is already wanted).
    pub fn start(&self, app: &AppHandle, settings: &Settings) -> Result<(), String> {
        let gen = {
            let mut g = self.inner.lock().unwrap();
            if g.desired && g.child.is_some() {
                return Ok(());
            }
            g.desired = true;
            g.generation += 1;
            g.restarts = 0;
            g.last_error = None;
            g.generation
        };
        self.spawn_once(app.clone(), settings.clone(), gen)
    }

    fn spawn_once(&self, app: AppHandle, settings: Settings, gen: u64) -> Result<(), String> {
        let paths = resolve_paths(&app, &settings);
        fs::create_dir_all(&paths.data_dir).map_err(|e| format!("cannot create data dir: {e}"))?;
        crate::crash::set_dir(&paths.data_dir);
        fs::create_dir_all(&paths.log_dir).ok();
        let log_path = paths.log_dir.join("backend.log");
        rotate_log(&log_path);
        let browser = detect_browser();
        let b = resolve_bundled(&app);
        let (llama, piper) = (b.llama_server, b.piper);
        if llama.is_none() && settings.llm_runtime == LlmRuntime::Builtin {
            log::warn!("bundled llama-server not found next to the app; the backend will report the model as unavailable");
        }
        let spec = build_spec(&SpecInputs {
            settings: &settings,
            data_dir: &paths.data_dir,
            dashboard_dist: paths.dashboard_dist.as_deref(),
            browser: browser.as_deref(),
            parent_pid: std::process::id(),
            llama_server: llama.as_deref(),
            llama_lib_dir: b.llama_lib_dir.as_deref(),
            piper: piper.as_deref(),
            tokens: crate::engine_link::tokens(),
        });
        if paths.dashboard_dist.is_none() {
            log::warn!("bundled dashboard not found; the backend will serve the API only");
        }
        let cmd = app
            .shell()
            .sidecar(SIDECAR_NAME)
            .map_err(|e| format!("sidecar not found: {e}"))?
            .args(spec.args.clone())
            .envs(spec.env.clone())
            .current_dir(spec.cwd.clone());
        let spawned = cmd.spawn();
        let mut g = self.inner.lock().unwrap();
        g.log_file = Some(log_path.clone());
        let (mut rx, child) = match spawned {
            Ok(v) => v,
            Err(e) => {
                g.state = SidecarState::Failed;
                g.desired = false;
                g.last_error = Some(format!("could not start the backend: {e}"));
                return Err(g.last_error.clone().unwrap());
            }
        };
        append_log(&log_path, &format!("--- lumi-api started (pid {}) args {:?}\n", child.pid(), spec.args));
        log::info!("backend sidecar started, pid {}", child.pid());
        g.child = Some(child);
        g.state = if g.restarts > 0 { SidecarState::Restarting } else { SidecarState::Starting };
        g.started_at = Some(Instant::now());
        drop(g);

        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut log = OpenOptions::new().create(true).append(true).open(&log_path).ok();
            while let Some(event) = rx.recv().await {
                match event {
                    CommandEvent::Stdout(line) | CommandEvent::Stderr(line) => {
                        if let Some(f) = log.as_mut() {
                            let _ = f.write_all(&line);
                            if !line.ends_with(b"\n") {
                                let _ = f.write_all(b"\n");
                            }
                        }
                    }
                    CommandEvent::Error(e) => {
                        if let Some(f) = log.as_mut() {
                            let _ = writeln!(f, "[desktop] sidecar error: {e}");
                        }
                    }
                    CommandEvent::Terminated(p) => {
                        let msg = exit_message(p.code, p.signal);
                        if let Some(f) = log.as_mut() {
                            let _ = writeln!(f, "--- {msg}");
                        }
                        this.on_exit(app.clone(), gen, msg, p.code, p.signal).await;
                        break;
                    }
                    _ => {}
                }
            }
        });
        Ok(())
    }

    async fn on_exit(&self, app: AppHandle, gen: u64, msg: String, code: Option<i32>, signal: Option<i32>) {
        let delay = {
            let mut g = self.inner.lock().unwrap();
            if g.generation != gen {
                return; // an older process; a newer one is in charge
            }
            g.child = None;
            if !g.desired {
                g.state = SidecarState::Stopped;
                return;
            }
            if code == Some(crate::crash::RESTART_EXIT_CODE) {
                log::info!("the engine asked to be restarted");
            } else {
                log::warn!("{msg}; restarting");
                // opt-in crash report, shown to the person on the Help page (never sent by the app)
                crate::crash::record_engine_exit(code, signal);
            }
            if g.started_at.map(|t| t.elapsed() > STABLE_AFTER).unwrap_or(false) {
                g.restarts = 0;
            }
            g.restarts += 1;
            g.state = SidecarState::Restarting;
            let delay = backoff_delay(g.restarts);
            g.last_error = Some(format!("{msg}; restart {} in {} s (see backend.log)", g.restarts, delay.as_secs()));
            delay
        };
        tokio::time::sleep(delay).await;
        let still_wanted = {
            let g = self.inner.lock().unwrap();
            g.desired && g.generation == gen && g.child.is_none()
        };
        if still_wanted {
            let settings = app.state::<crate::AppState>().settings.get();
            if let Err(e) = self.spawn_once(app.clone(), settings, gen) {
                log::error!("restart failed: {e}");
            }
        }
    }

    /// Stop the sidecar: SIGTERM first (graceful uvicorn shutdown), then kill after `grace`.
    pub fn stop(&self, grace: Duration) {
        let child = {
            let mut g = self.inner.lock().unwrap();
            g.desired = false;
            g.generation += 1;
            g.state = SidecarState::Stopped;
            g.child.take()
        };
        if let Some(child) = child {
            terminate(child, grace);
        }
    }
}

/// Ask the process to exit and wait up to `grace`, then kill it.
pub fn terminate(child: CommandChild, grace: Duration) {
    let pid = child.pid();
    #[cfg(unix)]
    {
        // SAFETY: plain kill(2) on a pid we spawned.
        unsafe {
            libc::kill(pid as libc::pid_t, libc::SIGTERM);
        }
        let deadline = Instant::now() + grace;
        while Instant::now() < deadline {
            if !pid_alive(pid) {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
    #[cfg(not(unix))]
    let _ = grace;
    log::info!("killing backend pid {pid}");
    let _ = child.kill();
}

#[cfg(unix)]
pub fn pid_alive(pid: u32) -> bool {
    // SAFETY: signal 0 only checks for existence.
    unsafe { libc::kill(pid as libc::pid_t, 0) == 0 }
}

pub fn exit_message(code: Option<i32>, signal: Option<i32>) -> String {
    match (code, signal) {
        (Some(c), _) => format!("The backend exited with code {c}"),
        (None, Some(s)) => format!("The backend was stopped by signal {s}"),
        _ => "The backend exited".to_string(),
    }
}

fn rotate_log(path: &Path) {
    if fs::metadata(path).map(|m| m.len() > LOG_ROTATE_BYTES).unwrap_or(false) {
        let _ = fs::rename(path, path.with_extension("log.1"));
    }
}

fn append_log(path: &Path, text: &str) {
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = f.write_all(text.as_bytes());
    }
}

/// Is something already listening on 127.0.0.1:port?
pub fn port_in_use(port: u16) -> bool {
    std::net::TcpListener::bind(("127.0.0.1", port)).is_err()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inputs<'a>(s: &'a Settings, data: &'a Path, dist: Option<&'a Path>, browser: Option<&'a Path>) -> SpecInputs<'a> {
        SpecInputs { settings: s, data_dir: data, dashboard_dist: dist, browser, parent_pid: 4242, llama_server: None, llama_lib_dir: None, piper: None, tokens: None }
    }

    #[test]
    fn spec_has_port_and_desktop_env() {
        let mut s = Settings { backend_port: 8123, ..Settings::default() };
        s.extra_env.insert("MA_LOG_LEVEL".into(), "debug".into());
        let data = PathBuf::from("/tmp/lumi-data");
        let dist = PathBuf::from("/opt/lumi/dashboard");
        let llama = PathBuf::from("/opt/lumi/llama-server");
        let piper = PathBuf::from("/opt/lumi/piper");
        let libs = PathBuf::from("/opt/lumi/llama");
        let mut i = inputs(&s, &data, Some(&dist), None);
        i.llama_server = Some(&llama);
        i.llama_lib_dir = Some(&libs);
        i.piper = Some(&piper);
        let spec = build_spec(&i);
        assert_eq!(spec.args, vec!["--host", "127.0.0.1", "--port", "8123"]);
        assert_eq!(spec.env["MA_PORT"], "8123");
        assert_eq!(spec.env["MA_DESKTOP"], "1");
        assert_eq!(spec.env["MA_DATA_DIR"], "/tmp/lumi-data");
        assert_eq!(spec.env["MA_FRONTEND_DIST"], "/opt/lumi/dashboard");
        if std::env::var_os("MA_LLM_BACKEND").is_none() {
            assert_eq!(spec.env["MA_LLM_BACKEND"], "llamacpp");
            assert_eq!(spec.env["MA_SEARCH_BACKEND"], "builtin");
        }
        assert!(!spec.env.contains_key("MA_OLLAMA_URL"), "Ollama is not part of the default flow");
        assert!(!spec.env.contains_key("MA_SEARXNG_URL"));
        if std::env::var_os("MA_LLAMA_SERVER_BINARY").is_none() {
            assert_eq!(spec.env["MA_LLAMA_SERVER_BINARY"], "/opt/lumi/llama-server");
        }
        if std::env::var_os("MA_LLAMA_LIB_DIR").is_none() {
            assert_eq!(spec.env["MA_LLAMA_LIB_DIR"], "/opt/lumi/llama");
        }
        if std::env::var_os("MA_PIPER_BINARY").is_none() {
            assert_eq!(spec.env["MA_PIPER_BINARY"], "/opt/lumi/piper");
        }
        assert_eq!(spec.env["MA_PUBLIC_BASE_URL"], "http://127.0.0.1:8123");
        assert_eq!(spec.env["MA_DESKTOP_PARENT_PID"], "4242");
        assert_eq!(spec.env["MA_DESKTOP_WATCH_STDIN"], "1");
        assert_eq!(spec.env["MA_LOG_LEVEL"], "debug");
        assert_eq!(spec.cwd, data);
    }

    #[test]
    fn advanced_own_server_and_searxng() {
        let s = Settings {
            llm_runtime: LlmRuntime::Ollama,
            ollama_url: "http://gpu-box:11434/".into(),
            search_backend: SearchBackend::Searxng,
            ..Settings::default()
        };
        let data = PathBuf::from("/d");
        let llama = PathBuf::from("/opt/lumi/llama-server");
        let mut i = inputs(&s, &data, None, None);
        i.llama_server = Some(&llama);
        let spec = build_spec(&i);
        assert_eq!(spec.env["MA_LLM_BACKEND"], "ollama");
        assert_eq!(spec.env["MA_OLLAMA_URL"], "http://gpu-box:11434");
        assert_eq!(spec.env["MA_OLLAMA_MODEL"], "qwen3:4b");
        assert!(!spec.env.contains_key("MA_LLAMA_SERVER_BINARY"));
        assert_eq!(spec.env["MA_SEARCH_BACKEND"], "searxng");
        assert_eq!(spec.env["MA_SEARXNG_URL"], "http://127.0.0.1:8080");
    }

    #[test]
    fn placeholders_are_not_bundled_binaries() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("llama-server");
        fs::write(&p, b"#!/bin/sh\n# LUMI-PLACEHOLDER-SIDECAR\nexit 1\n").unwrap();
        assert!(is_placeholder(&p));
        fs::write(&p, b"\x7fELF....").unwrap();
        assert!(!is_placeholder(&p));
        assert!(bundled_binary("definitely-not-shipped").is_none());
    }

    #[test]
    fn spec_without_dashboard_or_browser() {
        let s = Settings::default();
        let data = PathBuf::from("/d");
        let spec = build_spec(&inputs(&s, &data, None, None));
        assert!(!spec.env.contains_key("MA_FRONTEND_DIST"));
        assert!(!spec.env.contains_key("MA_BROWSER_EXECUTABLE"));
    }

    #[test]
    fn spec_passes_detected_browser() {
        let s = Settings::default();
        let data = PathBuf::from("/d");
        let chrome = PathBuf::from("/usr/bin/google-chrome");
        let spec = build_spec(&inputs(&s, &data, None, Some(&chrome)));
        if std::env::var_os("MA_BROWSER_EXECUTABLE").is_none() {
            assert_eq!(spec.env["MA_BROWSER_EXECUTABLE"], "/usr/bin/google-chrome");
        }
    }

    #[test]
    fn spec_carries_the_local_tokens() {
        let s = Settings::default();
        let data = PathBuf::from("/d");
        let t = crate::engine_link::LocalTokens { api_token: "full".into(), extension_token: "ext".into() };
        let mut i = inputs(&s, &data, None, None);
        i.tokens = Some(&t);
        let spec = build_spec(&i);
        if std::env::var_os("MA_API_TOKEN").is_none() {
            assert_eq!(spec.env["MA_API_TOKEN"], "full");
        }
        if std::env::var_os("MA_EXTENSION_TOKEN").is_none() {
            assert_eq!(spec.env["MA_EXTENSION_TOKEN"], "ext");
        }
        // without tokens (they could not be created) the engine is started as before
        let spec = build_spec(&inputs(&s, &data, None, None));
        assert!(!spec.env.contains_key("MA_EXTENSION_TOKEN"));
        // the user's own MA_API_TOKEN wins (and Settings::token() returns it too)
        let mut s2 = Settings::default();
        s2.extra_env.insert("MA_API_TOKEN".into(), "mine".into());
        let mut i = inputs(&s2, &data, None, None);
        i.tokens = Some(&t);
        assert_eq!(build_spec(&i).env["MA_API_TOKEN"], "mine");
    }

    #[test]
    fn extra_env_overrides_defaults() {
        let mut s = Settings::default();
        s.extra_env.insert("MA_LLM_BACKEND".into(), "fake".into());
        let data = PathBuf::from("/d");
        assert_eq!(build_spec(&inputs(&s, &data, None, None)).env["MA_LLM_BACKEND"], "fake");
    }

    #[test]
    fn exit_messages() {
        assert_eq!(exit_message(Some(3), None), "The backend exited with code 3");
        assert_eq!(exit_message(None, Some(9)), "The backend was stopped by signal 9");
        assert_eq!(exit_message(None, None), "The backend exited");
    }

    #[test]
    fn backoff_grows_and_caps() {
        let d: Vec<u64> = (1..=9).map(|a| backoff_delay(a).as_secs()).collect();
        assert_eq!(d, vec![1, 2, 4, 8, 16, 32, 60, 60, 60]);
        assert_eq!(backoff_delay(0).as_secs(), 1);
    }

    #[test]
    fn browser_detection_does_not_panic() {
        let _ = browser_candidates();
        if let Some(p) = detect_browser() {
            assert!(p.is_file());
        }
    }

    #[test]
    fn port_probe() {
        let l = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = l.local_addr().unwrap().port();
        assert!(port_in_use(port));
        drop(l);
    }
}
