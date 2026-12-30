//! How other programs on this computer reach Lumi's engine.
//!
//! - The bundled engine runs with two tokens generated once per installation and kept in
//!   `<app data dir>/local-tokens.json` (0600): the full **local token** (`MA_API_TOKEN`, used by
//!   this app and the dashboard it shows) and the **extension token** (`MA_EXTENSION_TOKEN`, which
//!   the engine accepts only on the endpoints the browser extension uses).
//! - The running app publishes `<app data dir>/engine.json` (0600) with
//!   `{port, url, extension_token, pid, app_version, account}` for the native messaging host
//!   (`nmhost`), which hands it to the extension. The file is removed when the app quits.
//!
//! The app data dir is computed here (not by Tauri) so the native messaging host, which runs
//! without Tauri, finds exactly the same files.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Bundle identifier (`tauri.conf.json` > identifier): the name of the app's data folder.
pub const IDENTIFIER: &str = "ai.lumi.desktop";
pub const ENGINE_FILE: &str = "engine.json";
pub const TOKENS_FILE: &str = "local-tokens.json";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Os {
    Linux,
    MacOs,
    Windows,
}

impl Os {
    pub const fn current() -> Os {
        if cfg!(target_os = "macos") {
            Os::MacOs
        } else if cfg!(windows) {
            Os::Windows
        } else {
            Os::Linux
        }
    }
}

/// `<data dir>/ai.lumi.desktop`, like Tauri's `app_data_dir()`: `$XDG_DATA_HOME` or
/// `~/.local/share` (Linux), `~/Library/Application Support` (macOS), `%APPDATA%` (Windows).
pub fn app_data_dir_for(os: Os, env: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    let non_empty = |k: &str| env(k).filter(|v| !v.trim().is_empty());
    let base = match os {
        Os::Linux => non_empty("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| non_empty("HOME").map(|h| PathBuf::from(h).join(".local").join("share")))?,
        Os::MacOs => PathBuf::from(non_empty("HOME")?).join("Library").join("Application Support"),
        Os::Windows => non_empty("APPDATA")
            .map(PathBuf::from)
            .or_else(|| non_empty("USERPROFILE").map(|h| PathBuf::from(h).join("AppData").join("Roaming")))?,
    };
    Some(base.join(IDENTIFIER))
}

pub fn app_data_dir() -> Option<PathBuf> {
    app_data_dir_for(Os::current(), |k| std::env::var(k).ok())
}

/// Write a file readable only by the current user (atomically: temp file + rename).
pub fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("tmp");
    let _ = fs::remove_file(&tmp);
    {
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    fs::rename(&tmp, path)
}

pub fn random_token() -> String {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).expect("system random number generator");
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct LocalTokens {
    /// full access to the bundled engine (MA_API_TOKEN)
    pub api_token: String,
    /// extension endpoints only (MA_EXTENSION_TOKEN)
    pub extension_token: String,
}

fn valid(t: &str) -> bool {
    t.len() >= 32 && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Read the tokens, creating (or repairing) them when missing.
pub fn load_or_create_tokens(dir: &Path) -> std::io::Result<LocalTokens> {
    let path = dir.join(TOKENS_FILE);
    if let Ok(text) = fs::read_to_string(&path) {
        if let Ok(t) = serde_json::from_str::<LocalTokens>(&text) {
            if valid(&t.api_token) && valid(&t.extension_token) && t.api_token != t.extension_token {
                return Ok(t);
            }
        }
    }
    let t = LocalTokens { api_token: random_token(), extension_token: random_token() };
    write_private(&path, serde_json::to_string_pretty(&t)?.as_bytes())?;
    Ok(t)
}

static TOKENS: OnceLock<LocalTokens> = OnceLock::new();

/// Load the tokens once for this process (called at app start). Errors leave the engine without
/// tokens (open on 127.0.0.1, as before v4) rather than keeping the app from starting.
pub fn init_tokens(dir: &Path) -> Option<&'static LocalTokens> {
    if let Some(t) = TOKENS.get() {
        return Some(t);
    }
    match load_or_create_tokens(dir) {
        Ok(t) => Some(TOKENS.get_or_init(|| t)),
        Err(e) => {
            log::error!("could not create the local engine tokens in {}: {e}", dir.display());
            None
        }
    }
}

pub fn tokens() -> Option<&'static LocalTokens> {
    TOKENS.get()
}

/// The account the extension shows ("Connected to Lumi as …"); no secrets.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct AccountInfo {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub picture: Option<String>,
}

impl AccountInfo {
    /// From the engine's `account` object (`GET /api/account` > account, WS `account`).
    pub fn from_engine(v: &serde_json::Value) -> Option<Self> {
        let o = v.as_object()?;
        let s = |k: &str| o.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
        let a = AccountInfo { name: s("name"), email: s("email"), picture: Some(s("picture")).filter(|p| !p.is_empty()) };
        (!a.name.is_empty() || !a.email.is_empty()).then_some(a)
    }
}

/// `<app data dir>/engine.json`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct EngineInfo {
    /// port of the engine on 127.0.0.1 (0 with a team server)
    pub port: u16,
    /// base URL of the engine (`http://127.0.0.1:<port>`, or the team server's address)
    #[serde(default)]
    pub url: String,
    pub extension_token: String,
    /// pid of the running Lumi app
    pub pid: u32,
    #[serde(default)]
    pub app_version: String,
    #[serde(default)]
    pub account: Option<AccountInfo>,
}

impl EngineInfo {
    pub fn engine_url(&self) -> String {
        if self.url.trim().is_empty() {
            format!("http://127.0.0.1:{}", self.port)
        } else {
            self.url.trim().trim_end_matches('/').to_string()
        }
    }
}

pub fn write_engine_info(dir: &Path, info: &EngineInfo) -> std::io::Result<()> {
    write_private(&dir.join(ENGINE_FILE), serde_json::to_string_pretty(info)?.as_bytes())
}

pub fn read_engine_info(dir: &Path) -> Option<EngineInfo> {
    serde_json::from_str(&fs::read_to_string(dir.join(ENGINE_FILE)).ok()?).ok()
}

/// Remove engine.json, but only when it is ours (another copy of Lumi may have replaced it).
pub fn remove_engine_info(dir: &Path, pid: u32) {
    if read_engine_info(dir).map(|i| i.pid == pid).unwrap_or(false) {
        let _ = fs::remove_file(dir.join(ENGINE_FILE));
    }
}

// ------------------------------------------------------------------------- the running app

static ACCOUNT: std::sync::Mutex<Option<AccountInfo>> = std::sync::Mutex::new(None);

/// What engine.json should say for these settings (None: no engine the extension may use).
pub fn engine_info_for(settings: &crate::settings::Settings, tokens: Option<&LocalTokens>, pid: u32) -> Option<EngineInfo> {
    let (port, url, extension_token) = if let Some(t) = settings.team() {
        // A team server: the extension talks to it with the same access code as this app.
        (0, t.url.trim().trim_end_matches('/').to_string(), t.token.trim().to_string())
    } else if settings.runs_local_engine() {
        (settings.backend_port, String::new(), tokens?.extension_token.clone())
    } else {
        // advanced external / Docker engines: pair with their address and token, if any
        (0, settings.backend_url(), settings.token().unwrap_or_default())
    };
    Some(EngineInfo {
        port,
        url,
        extension_token,
        pid,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        account: ACCOUNT.lock().ok().and_then(|a| a.clone()),
    })
}

/// Write (or refresh) engine.json for the running app. Called at start, after settings changes and
/// when the signed-in account changes.
pub fn publish(settings: &crate::settings::Settings) {
    let Some(dir) = app_data_dir() else { return };
    match engine_info_for(settings, tokens(), std::process::id()) {
        Some(info) => {
            if read_engine_info(&dir).as_ref() != Some(&info) {
                if let Err(e) = write_engine_info(&dir, &info) {
                    log::warn!("could not write {}: {e}", dir.join(ENGINE_FILE).display());
                }
            }
        }
        None => remove_engine_info(&dir, std::process::id()),
    }
}

/// The engine reported the signed-in account (WS `account`, `GET /api/account`).
pub fn set_account(settings: &crate::settings::Settings, account: Option<AccountInfo>) {
    let changed = {
        let mut a = ACCOUNT.lock().unwrap();
        let changed = *a != account;
        *a = account;
        changed
    };
    if changed {
        publish(settings);
    }
}

/// The app quits: the extension should no longer be told Lumi is running.
pub fn unpublish() {
    if let Some(dir) = app_data_dir() {
        remove_engine_info(&dir, std::process::id());
    }
}

/// Is a process with this pid alive?
pub fn pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    #[cfg(unix)]
    {
        // SAFETY: signal 0 only checks for existence; EPERM still means it exists.
        let r = unsafe { libc::kill(pid as libc::pid_t, 0) };
        r == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    }
    #[cfg(not(unix))]
    {
        use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
        let mut sys = System::new();
        let p = Pid::from_u32(pid);
        sys.refresh_processes_specifics(ProcessesToUpdate::Some(&[p]), true, ProcessRefreshKind::nothing());
        sys.process(p).is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env(vars: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let m: HashMap<String, String> = vars.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        move |k| m.get(k).cloned()
    }

    #[test]
    fn data_dir_per_os() {
        assert_eq!(
            app_data_dir_for(Os::Linux, env(&[("HOME", "/home/a")])).unwrap(),
            PathBuf::from("/home/a/.local/share/ai.lumi.desktop")
        );
        // XDG_DATA_HOME must be absolute, and "/data" has no drive letter, so on a Windows host
        // (where these Linux paths are only computed in tests) use a path Windows calls absolute
        let xdg = if cfg!(windows) { r"C:\data" } else { "/data" };
        assert_eq!(
            app_data_dir_for(Os::Linux, env(&[("HOME", "/home/a"), ("XDG_DATA_HOME", xdg)])).unwrap(),
            PathBuf::from(xdg).join("ai.lumi.desktop")
        );
        // a relative XDG_DATA_HOME is ignored (as the XDG spec and Tauri do)
        assert_eq!(
            app_data_dir_for(Os::Linux, env(&[("HOME", "/home/a"), ("XDG_DATA_HOME", "rel")])).unwrap(),
            PathBuf::from("/home/a/.local/share/ai.lumi.desktop")
        );
        assert_eq!(
            app_data_dir_for(Os::MacOs, env(&[("HOME", "/Users/a")])).unwrap(),
            PathBuf::from("/Users/a/Library/Application Support/ai.lumi.desktop")
        );
        assert_eq!(
            app_data_dir_for(Os::Windows, env(&[("APPDATA", r"C:\Users\a\AppData\Roaming")])).unwrap(),
            PathBuf::from(r"C:\Users\a\AppData\Roaming").join("ai.lumi.desktop")
        );
        assert!(app_data_dir_for(Os::MacOs, env(&[])).is_none());
    }

    #[test]
    fn tokens_are_created_once_and_private() {
        let dir = tempfile::tempdir().unwrap();
        let a = load_or_create_tokens(dir.path()).unwrap();
        assert!(valid(&a.api_token) && valid(&a.extension_token));
        assert_ne!(a.api_token, a.extension_token);
        let b = load_or_create_tokens(dir.path()).unwrap();
        assert_eq!(a, b, "tokens survive a restart (an engine left running keeps working)");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(dir.path().join(TOKENS_FILE)).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        // a damaged file is replaced
        fs::write(dir.path().join(TOKENS_FILE), r#"{"api_token":"x","extension_token":"x"}"#).unwrap();
        let c = load_or_create_tokens(dir.path()).unwrap();
        assert_ne!(c.api_token, "x");
    }

    #[test]
    fn engine_info_roundtrip_and_cleanup() {
        let dir = tempfile::tempdir().unwrap();
        let info = EngineInfo {
            port: 8123,
            url: String::new(),
            extension_token: "ext".into(),
            pid: 42,
            app_version: "1.2.3".into(),
            account: Some(AccountInfo { name: "Priya".into(), email: "p@x.com".into(), picture: None }),
        };
        write_engine_info(dir.path(), &info).unwrap();
        let back = read_engine_info(dir.path()).unwrap();
        assert_eq!(back, info);
        assert_eq!(back.engine_url(), "http://127.0.0.1:8123");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(dir.path().join(ENGINE_FILE)).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        // the minimal contract form {port, extension_token, pid} also parses
        fs::write(dir.path().join(ENGINE_FILE), r#"{"port": 8000, "extension_token": "t", "pid": 7}"#).unwrap();
        assert_eq!(read_engine_info(dir.path()).unwrap().engine_url(), "http://127.0.0.1:8000");
        remove_engine_info(dir.path(), 8);
        assert!(dir.path().join(ENGINE_FILE).exists(), "another app's file is kept");
        remove_engine_info(dir.path(), 7);
        assert!(!dir.path().join(ENGINE_FILE).exists());
    }

    #[test]
    fn account_from_engine() {
        let v = serde_json::json!({"provider": "google", "sub": "1", "name": "Priya", "email": "p@x.com", "picture": ""});
        assert_eq!(AccountInfo::from_engine(&v), Some(AccountInfo { name: "Priya".into(), email: "p@x.com".into(), picture: None }));
        assert_eq!(AccountInfo::from_engine(&serde_json::Value::Null), None);
        assert_eq!(AccountInfo::from_engine(&serde_json::json!({})), None);
    }

    #[test]
    fn engine_info_for_each_setup() {
        use crate::settings::{Settings, TeamServer};
        let t = LocalTokens { api_token: "full".into(), extension_token: "ext".into() };
        let s = Settings { backend_port: 8123, ..Settings::default() };
        let i = engine_info_for(&s, Some(&t), 9).unwrap();
        assert_eq!((i.port, i.engine_url(), i.extension_token.as_str(), i.pid), (8123, "http://127.0.0.1:8123".to_string(), "ext", 9));
        assert!(engine_info_for(&s, None, 9).is_none(), "no extension token: nothing to hand out");
        let team = Settings { team_server: Some(TeamServer { url: "https://lumi.acme.com".into(), token: "code".into() }), ..Settings::default() };
        let i = engine_info_for(&team, Some(&t), 9).unwrap();
        assert_eq!(i.engine_url(), "https://lumi.acme.com");
        assert_eq!(i.extension_token, "code");
        assert!(!i.extension_token.contains("full"), "the local full token never leaves through engine.json");
    }

    #[test]
    fn own_pid_is_alive() {
        assert!(pid_alive(std::process::id()));
        assert!(!pid_alive(0));
    }
}
