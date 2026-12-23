//! The bundled backend (`meetmind-api` sidecar): command construction and a supervisor that
//! restarts it with exponential backoff when it crashes.

use crate::settings::Settings;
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

pub const SIDECAR_NAME: &str = "meetmind-api";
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
    env.insert("MA_OLLAMA_URL".into(), i.settings.ollama_base());
    env.insert("MA_SEARXNG_URL".into(), i.settings.searxng_url.trim_end_matches('/').to_string());
    env.insert("MA_DESKTOP_PARENT_PID".into(), i.parent_pid.to_string());
    // The shell plugin keeps a pipe on the sidecar's stdin; EOF there means this app is gone.
    env.insert("MA_DESKTOP_WATCH_STDIN".into(), "1".into());
    env.insert("PYTHONUNBUFFERED".into(), "1".into());
    // Speech models live in the data dir (the backend puts Whisper in <data>/whisper itself).
    // Piper voices: <data>/piper, unless the user configured their own.
    let piper = i.data_dir.join("piper");
    set_default(&mut env, "MA_PIPER_VOICES_DIR", piper.display().to_string());
    set_default(&mut env, "MA_PIPER_VOICE", piper.join("en_US-ljspeech-medium.onnx").display().to_string());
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
        fs::create_dir_all(&paths.log_dir).ok();
        let log_path = paths.log_dir.join("backend.log");
        rotate_log(&log_path);
        let browser = detect_browser();
        let spec = build_spec(&SpecInputs {
            settings: &settings,
            data_dir: &paths.data_dir,
            dashboard_dist: paths.dashboard_dist.as_deref(),
            browser: browser.as_deref(),
            parent_pid: std::process::id(),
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
        append_log(&log_path, &format!("--- meetmind-api started (pid {}) args {:?}\n", child.pid(), spec.args));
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
                        this.on_exit(app.clone(), gen, msg).await;
                        break;
                    }
                    _ => {}
                }
            }
        });
        Ok(())
    }

    async fn on_exit(&self, app: AppHandle, gen: u64, msg: String) {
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
            log::warn!("{msg}; restarting");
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
        SpecInputs { settings: s, data_dir: data, dashboard_dist: dist, browser, parent_pid: 4242 }
    }

    #[test]
    fn spec_has_port_and_env() {
        let mut s = Settings { backend_port: 8123, ollama_url: "http://127.0.0.1:11434/".into(), ..Settings::default() };
        s.extra_env.insert("MA_LLM_BACKEND".into(), "fake".into());
        let data = PathBuf::from("/tmp/mm-data");
        let dist = PathBuf::from("/opt/meetmind/dashboard");
        let spec = build_spec(&inputs(&s, &data, Some(&dist), None));
        assert_eq!(spec.args, vec!["--host", "127.0.0.1", "--port", "8123"]);
        assert_eq!(spec.env["MA_PORT"], "8123");
        assert_eq!(spec.env["MA_DATA_DIR"], "/tmp/mm-data");
        assert_eq!(spec.env["MA_FRONTEND_DIST"], "/opt/meetmind/dashboard");
        assert_eq!(spec.env["MA_OLLAMA_URL"], "http://127.0.0.1:11434");
        assert_eq!(spec.env["MA_SEARXNG_URL"], "http://127.0.0.1:8080");
        assert_eq!(spec.env["MA_PUBLIC_BASE_URL"], "http://127.0.0.1:8123");
        assert_eq!(spec.env["MA_DESKTOP_PARENT_PID"], "4242");
        assert_eq!(spec.env["MA_DESKTOP_WATCH_STDIN"], "1");
        assert_eq!(spec.env["MA_LLM_BACKEND"], "fake");
        assert_eq!(spec.cwd, data);
        if std::env::var_os("MA_PIPER_VOICES_DIR").is_none() {
            assert_eq!(spec.env["MA_PIPER_VOICES_DIR"], "/tmp/mm-data/piper");
        }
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
    fn extra_env_overrides_defaults() {
        let mut s = Settings::default();
        s.extra_env.insert("MA_OLLAMA_URL".into(), "http://gpu-box:11434".into());
        let data = PathBuf::from("/d");
        assert_eq!(build_spec(&inputs(&s, &data, None, None)).env["MA_OLLAMA_URL"], "http://gpu-box:11434");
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
