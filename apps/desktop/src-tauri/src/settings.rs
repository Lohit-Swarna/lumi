//! Desktop settings, persisted as JSON in the app config dir (`settings.json`).
//!
//! These are settings of the desktop app itself (which backend, audio devices, where the companion
//! sits, onboarding progress). Lumi's behaviour settings (joining policy, assistant, models) live in
//! the backend and are read and written through `GET|PUT /api/settings`; the `companion` section
//! of those is cached here in [`CompanionSettings`] so the app behaves while the backend starts.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

pub const DEFAULT_PORT: u16 = 8000;
pub const DEFAULT_OLLAMA_URL: &str = "http://127.0.0.1:11434";
pub const DEFAULT_SEARXNG_URL: &str = "http://127.0.0.1:8080";
pub const DEFAULT_OLLAMA_MODEL: &str = "qwen3:4b";

/// How the backend is provided.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum BackendMode {
    /// Run the bundled `lumi-api` sidecar (default: nothing to install).
    #[default]
    Sidecar,
    /// Advanced: `docker compose up -d` in a checkout (`docker_compose_dir`).
    Docker,
    /// Advanced: a backend that already runs at `external_backend_url`.
    External,
}

/// Where the language model runs (sidecar mode).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum LlmRuntime {
    /// The bundled runtime, models downloaded during setup (default).
    #[default]
    Builtin,
    /// Advanced: "use my own server" (an Ollama-compatible server at `ollama_url`).
    Ollama,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SearchBackend {
    #[default]
    Builtin,
    Searxng,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum Side {
    Left,
    #[default]
    Right,
}

/// Where the orb sits on one monitor: the edge and the vertical position of its centre as a
/// fraction of the monitor's work area height.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct EdgePos {
    pub side: Side,
    pub y: f64,
}

impl Default for EdgePos {
    fn default() -> Self {
        Self { side: Side::Right, y: 0.62 }
    }
}

/// `settings.companion` of the backend (contract v2, `join_mode` from v3), cached.
///
/// Every field has a default, so settings files written by older versions (without `"auto"` as a
/// join mode, or without the field at all) still load.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct CompanionSettings {
    /// ask | auto | calendar | quiet | never
    pub join_policy: String,
    /// auto (default: join as a visible participant when the meeting link allows it, otherwise
    /// listen on this computer) | listen_local | participant_bot
    pub join_mode: String,
    /// per app: inherit | ask | auto | quiet | never
    pub apps: BTreeMap<String, String>,
    pub snooze_until: Option<String>,
    pub ask_timeout_s: u32,
    pub remind_consent: bool,
    pub calendar_ics_urls: Vec<String>,
    pub show_companion: bool,
    pub launch_at_login: bool,
}

pub const DEFAULT_JOIN_MODE: &str = "auto";
pub const JOIN_MODES: [&str; 3] = ["auto", "listen_local", "participant_bot"];

pub const APP_KEYS: [&str; 6] = ["google_meet", "teams", "zoom", "webex", "slack", "other"];

impl Default for CompanionSettings {
    fn default() -> Self {
        Self {
            join_policy: "ask".into(),
            join_mode: DEFAULT_JOIN_MODE.into(),
            apps: APP_KEYS.iter().map(|k| (k.to_string(), "inherit".to_string())).collect(),
            snooze_until: None,
            ask_timeout_s: 45,
            remind_consent: true,
            calendar_ics_urls: Vec::new(),
            show_companion: true,
            launch_at_login: true,
        }
    }
}

impl CompanionSettings {
    /// Read `settings.companion` from a full backend settings document (missing keys = defaults).
    pub fn from_backend(settings: &serde_json::Value) -> Self {
        settings
            .get("companion")
            .and_then(|c| serde_json::from_value::<CompanionSettings>(c.clone()).ok())
            .map(|mut c| {
                c.normalize();
                for k in APP_KEYS {
                    c.apps.entry(k.to_string()).or_insert_with(|| "inherit".into());
                }
                c
            })
            .unwrap_or_default()
    }

    /// Unknown or empty join modes (a newer or broken backend) fall back to the default.
    pub fn normalize(&mut self) {
        if !JOIN_MODES.contains(&self.join_mode.as_str()) {
            self.join_mode = DEFAULT_JOIN_MODE.into();
        }
    }

    /// Paused until this time (UTC), if a snooze is active.
    pub fn snoozed_until(&self, now: chrono::DateTime<chrono::Utc>) -> Option<chrono::DateTime<chrono::Utc>> {
        let s = self.snooze_until.as_deref()?.trim();
        let t = chrono::DateTime::parse_from_rfc3339(s)
            .map(|t| t.with_timezone(&chrono::Utc))
            .or_else(|_| chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S%.f").map(|n| n.and_utc()))
            .ok()?;
        (t > now).then_some(t)
    }

    pub fn is_paused(&self, now: chrono::DateTime<chrono::Utc>) -> bool {
        self.join_policy == "never" || self.snoozed_until(now).is_some()
    }
}

/// "Use a team server" (Settings > Advanced): Lumi's engine runs on a server the user's company
/// runs; this app then starts no engine of its own and the participant runs on that server.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct TeamServer {
    /// the server's address, e.g. `https://lumi.example.com`
    pub url: String,
    /// the access code IT gave out (the server's `MA_API_TOKEN` or a session token)
    #[serde(default)]
    pub token: String,
}

impl TeamServer {
    /// Normalise the address the user typed: trim, add `https://` when no scheme was given, drop a
    /// trailing slash. Errors are worded for people, not engineers.
    pub fn normalized(&self) -> Result<TeamServer, String> {
        let mut url = self.url.trim().trim_end_matches('/').to_string();
        if url.is_empty() {
            return Err("Enter the address your IT team gave you.".into());
        }
        if !url.contains("://") {
            url = format!("https://{url}");
        }
        match url::Url::parse(&url) {
            Ok(u) if (u.scheme() == "http" || u.scheme() == "https") && u.host_str().is_some() && u.query().is_none() => {}
            _ => return Err("That address doesn't look right. It usually looks like lumi.yourcompany.com.".into()),
        }
        let token = self.token.trim().to_string();
        if token.len() > 4096 || token.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err("That access code doesn't look right. Copy it again without spaces.".into());
        }
        Ok(TeamServer { url, token })
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Settings {
    pub backend_mode: BackendMode,
    pub llm_runtime: LlmRuntime,
    pub search_backend: SearchBackend,
    /// Port of the local backend (sidecar mode and docker mode).
    pub backend_port: u16,
    /// Backend URL in external mode, e.g. `http://192.168.1.20:8000`.
    pub external_backend_url: String,
    /// API token for a protected backend (`MA_API_TOKEN`), external mode.
    pub api_token: Option<String>,
    pub ollama_url: String,
    pub ollama_model: String,
    pub searxng_url: String,
    /// Backend data directory (`MA_DATA_DIR`). `None` = `<app data dir>/data`.
    pub data_dir: Option<String>,
    /// Checkout that contains `docker-compose.yml` (docker mode).
    pub docker_compose_dir: Option<String>,
    /// Start the services when the app starts.
    pub start_services_on_launch: bool,
    /// Start `ollama serve` when the Ollama runtime is selected and not running.
    pub manage_ollama: bool,
    /// Launch Lumi at login (tauri-plugin-autostart). Turned on at the end of onboarding.
    pub autostart: bool,
    /// Microphone (device name; `None` = system default).
    pub input_device: Option<String>,
    pub output_device: Option<String>,
    /// Also capture what the user hears (system audio) when listening on this computer.
    pub capture_system_audio: bool,
    /// Do not play Lumi's spoken answers.
    pub voice_muted: bool,
    /// Extra `MA_*` variables for the sidecar (advanced).
    pub extra_env: BTreeMap<String, String>,
    /// Onboarding finished.
    pub onboarding_done: bool,
    /// Last onboarding step, to resume after a restart.
    pub onboarding_step: Option<String>,
    /// "standard" | "light", chosen in onboarding.
    pub setup_profile: Option<String>,
    /// Model download was started (resume it after a restart).
    pub setup_started: bool,
    /// Companion position per monitor (key: name and size of the monitor).
    pub companion_positions: BTreeMap<String, EdgePos>,
    /// Monitor the companion was last placed on.
    pub companion_monitor: Option<String>,
    /// Last known `settings.companion` from the backend.
    pub companion: CompanionSettings,
    /// v4: talk to a team server instead of the engine on this computer (`None` = this computer).
    pub team_server: Option<TeamServer>,
    /// v4: look for updates on start and once a day (release builds with an update key only).
    pub auto_update: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            backend_mode: BackendMode::Sidecar,
            llm_runtime: LlmRuntime::Builtin,
            search_backend: SearchBackend::Builtin,
            backend_port: DEFAULT_PORT,
            external_backend_url: String::new(),
            api_token: None,
            ollama_url: DEFAULT_OLLAMA_URL.into(),
            ollama_model: DEFAULT_OLLAMA_MODEL.into(),
            searxng_url: DEFAULT_SEARXNG_URL.into(),
            data_dir: None,
            docker_compose_dir: None,
            start_services_on_launch: true,
            manage_ollama: true,
            autostart: false,
            input_device: None,
            output_device: None,
            capture_system_audio: true,
            voice_muted: false,
            extra_env: BTreeMap::new(),
            onboarding_done: false,
            onboarding_step: None,
            setup_profile: None,
            setup_started: false,
            companion_positions: BTreeMap::new(),
            companion_monitor: None,
            companion: CompanionSettings::default(),
            team_server: None,
            auto_update: true,
        }
    }
}

impl Settings {
    /// Base URL of the backend (no trailing slash).
    pub fn backend_url(&self) -> String {
        if let Some(t) = self.team() {
            return t.url.trim().trim_end_matches('/').to_string();
        }
        match self.backend_mode {
            BackendMode::External if !self.external_backend_url.trim().is_empty() => {
                self.external_backend_url.trim().trim_end_matches('/').to_string()
            }
            _ => format!("http://127.0.0.1:{}", self.backend_port),
        }
    }

    pub fn ollama_base(&self) -> String {
        self.ollama_url.trim().trim_end_matches('/').to_string()
    }

    /// The team server, when one is set (with an address).
    pub fn team(&self) -> Option<&TeamServer> {
        self.team_server.as_ref().filter(|t| !t.url.trim().is_empty())
    }

    /// This app runs the engine itself (the default): no team server and the bundled sidecar.
    pub fn runs_local_engine(&self) -> bool {
        self.team().is_none() && self.backend_mode == BackendMode::Sidecar
    }

    /// Token for API calls: the team server's access code; the configured one (external mode);
    /// `MA_API_TOKEN` (extra variables or the app's environment); or, for the engine this app
    /// runs, the local token it was started with (`engine_link`).
    pub fn token(&self) -> Option<String> {
        if let Some(t) = self.team() {
            return Some(t.token.trim().to_string()).filter(|t| !t.is_empty());
        }
        self.token_with_local(crate::engine_link::tokens().map(|t| t.api_token.as_str()))
    }

    pub fn token_with_local(&self, local: Option<&str>) -> Option<String> {
        let explicit = self
            .api_token
            .clone()
            .filter(|t| !t.trim().is_empty())
            .or_else(|| self.extra_env.get("MA_API_TOKEN").cloned())
            .or_else(|| std::env::var("MA_API_TOKEN").ok())
            .filter(|t| !t.trim().is_empty());
        explicit.or_else(|| {
            (self.backend_mode == BackendMode::Sidecar).then(|| local.map(String::from)).flatten().filter(|t| !t.is_empty())
        })
    }

    /// Normalise and check user input. Returns a human readable error.
    pub fn validate(&mut self) -> Result<(), String> {
        if self.backend_port < 1024 {
            return Err("Port must be between 1024 and 65535".into());
        }
        for (label, value) in [("Server URL", &mut self.ollama_url), ("Search server URL", &mut self.searxng_url)] {
            *value = value.trim().trim_end_matches('/').to_string();
            check_http_url(label, value)?;
        }
        if self.backend_mode == BackendMode::External {
            self.external_backend_url = self.external_backend_url.trim().trim_end_matches('/').to_string();
            check_http_url("Backend URL", &self.external_backend_url)?;
        }
        if self.backend_mode == BackendMode::Docker
            && self.docker_compose_dir.as_deref().map(str::trim).unwrap_or("").is_empty()
        {
            return Err("Docker mode needs the folder of a Lumi checkout".into());
        }
        for opt in [
            &mut self.data_dir,
            &mut self.docker_compose_dir,
            &mut self.input_device,
            &mut self.output_device,
            &mut self.api_token,
        ] {
            if opt.as_deref().map(|s| s.trim().is_empty()).unwrap_or(false) {
                *opt = None;
            }
        }
        if self.ollama_model.trim().is_empty() {
            self.ollama_model = DEFAULT_OLLAMA_MODEL.into();
        }
        for key in self.extra_env.keys() {
            if !key.starts_with("MA_") || !key.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_') {
                return Err(format!("Extra variable '{key}' must look like MA_SOMETHING"));
            }
        }
        if let Some(t) = &self.team_server {
            self.team_server = if t.url.trim().is_empty() { None } else { Some(t.normalized()?) };
        }
        for p in self.companion_positions.values_mut() {
            p.y = if p.y.is_finite() { p.y.clamp(0.0, 1.0) } else { 0.62 };
        }
        Ok(())
    }
}

fn check_http_url(label: &str, value: &str) -> Result<(), String> {
    match url::Url::parse(value) {
        Ok(u) if (u.scheme() == "http" || u.scheme() == "https") && u.host_str().is_some() => Ok(()),
        _ => Err(format!("{label} must be an http(s) URL, got '{value}'")),
    }
}

/// Read settings; a missing file gives defaults, a corrupt file is kept as `settings.json.bad`
/// and defaults are used, so a broken file never prevents the app from starting.
pub fn load(path: &Path) -> Settings {
    match fs::read_to_string(path) {
        Ok(text) => match serde_json::from_str::<Settings>(&text) {
            Ok(mut s) => {
                s.companion.normalize();
                s
            }
            Err(e) => {
                log::warn!("settings file {} is invalid ({e}); using defaults", path.display());
                let _ = fs::rename(path, path.with_extension("json.bad"));
                Settings::default()
            }
        },
        Err(_) => Settings::default(),
    }
}

/// Write atomically (temp file + rename).
pub fn save(path: &Path, settings: &Settings) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    {
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600); // it can hold the team server's access code
        }
        let mut f = opts.open(&tmp)?;
        f.write_all(serde_json::to_string_pretty(settings)?.as_bytes())?;
        f.sync_all()?;
    }
    fs::rename(&tmp, path)
}

/// Settings held in memory and mirrored to disk.
pub struct SettingsStore {
    path: PathBuf,
    inner: RwLock<Settings>,
}

impl SettingsStore {
    pub fn open(path: PathBuf) -> Self {
        let inner = RwLock::new(load(&path));
        Self { path, inner }
    }

    pub fn get(&self) -> Settings {
        self.inner.read().expect("settings lock").clone()
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn set(&self, mut next: Settings) -> Result<Settings, String> {
        next.validate()?;
        save(&self.path, &next).map_err(|e| format!("could not save settings: {e}"))?;
        *self.inner.write().expect("settings lock") = next.clone();
        Ok(next)
    }

    pub fn update(&self, f: impl FnOnce(&mut Settings)) -> Result<Settings, String> {
        let mut next = self.get();
        f(&mut next);
        self.set(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_when_missing() {
        let dir = tempfile::tempdir().unwrap();
        let s = load(&dir.path().join("settings.json"));
        assert_eq!(s, Settings::default());
        assert_eq!(s.backend_url(), "http://127.0.0.1:8000");
        assert_eq!(s.llm_runtime, LlmRuntime::Builtin);
        assert!(!s.onboarding_done);
        assert!(!s.autostart, "launch at login is turned on by onboarding, not by default");
        assert_eq!(s.companion.join_policy, "ask");
        assert_eq!(s.companion.apps.len(), 6);
    }

    #[test]
    fn roundtrip_persists() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested").join("settings.json");
        let store = SettingsStore::open(path.clone());
        let saved = store
            .update(|s| {
                s.backend_port = 8123;
                s.ollama_url = "http://localhost:11434/ ".into();
                s.input_device = Some("USB Mic".into());
                s.output_device = Some("  ".into());
                s.autostart = true;
                s.companion_positions.insert("DP-1@2560x1440".into(), EdgePos { side: Side::Left, y: 1.7 });
            })
            .unwrap();
        assert_eq!(saved.ollama_url, "http://localhost:11434");
        assert_eq!(saved.output_device, None);
        assert_eq!(saved.companion_positions["DP-1@2560x1440"].y, 1.0);
        let reopened = SettingsStore::open(path);
        assert_eq!(reopened.get(), saved);
        assert_eq!(reopened.get().backend_url(), "http://127.0.0.1:8123");
    }

    #[test]
    fn old_meetmind_files_and_unknown_fields_are_tolerated() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, r#"{"backend_port": 9001, "future_field": 1, "default_model": "x", "start_minimized": true}"#).unwrap();
        let s = load(&path);
        assert_eq!(s.backend_port, 9001);
        assert_eq!(s.ollama_url, DEFAULT_OLLAMA_URL);
    }

    #[test]
    fn corrupt_file_falls_back_and_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, "{ not json").unwrap();
        assert_eq!(load(&path), Settings::default());
        assert!(dir.path().join("settings.json.bad").exists());
    }

    #[test]
    fn validation_rejects_bad_input() {
        let mut s = Settings { backend_port: 80, ..Settings::default() };
        assert!(s.validate().is_err());
        let mut s = Settings { ollama_url: "ftp://x".into(), ..Settings::default() };
        assert!(s.validate().is_err());
        let mut s = Settings { backend_mode: BackendMode::Docker, ..Settings::default() };
        assert!(s.validate().is_err());
        let mut s = Settings::default();
        s.extra_env.insert("PATH".into(), "/tmp".into());
        assert!(s.validate().is_err());
        let mut s = Settings {
            backend_mode: BackendMode::External,
            external_backend_url: "http://10.0.0.2:8000/".into(),
            api_token: Some(" ".into()),
            ..Settings::default()
        };
        s.validate().unwrap();
        assert_eq!(s.backend_url(), "http://10.0.0.2:8000");
        assert_eq!(s.api_token, None);
    }

    #[test]
    fn enums_serialize_snake_case() {
        let s = Settings { backend_mode: BackendMode::External, llm_runtime: LlmRuntime::Ollama, ..Settings::default() };
        let v = serde_json::to_value(&s).unwrap();
        assert_eq!(v["backend_mode"], "external");
        assert_eq!(v["llm_runtime"], "ollama");
        assert_eq!(v["companion_positions"], serde_json::json!({}));
    }

    #[test]
    fn companion_settings_from_backend() {
        let doc = serde_json::json!({"assistant": {}, "companion": {"join_policy": "quiet", "apps": {"zoom": "never"}, "ask_timeout_s": 30}});
        let c = CompanionSettings::from_backend(&doc);
        assert_eq!(c.join_policy, "quiet");
        assert_eq!(c.apps["zoom"], "never");
        assert_eq!(c.apps["google_meet"], "inherit");
        assert_eq!(c.ask_timeout_s, 30);
        assert!(c.show_companion);
        // an older backend without the section: defaults
        assert_eq!(CompanionSettings::from_backend(&serde_json::json!({})), CompanionSettings::default());
    }

    #[test]
    fn join_mode_defaults_to_auto() {
        assert_eq!(CompanionSettings::default().join_mode, "auto");
        assert_eq!(Settings::default().companion.join_mode, "auto");
        // a backend document without join_mode, or with an unknown one
        let c = CompanionSettings::from_backend(&serde_json::json!({"companion": {"join_policy": "ask"}}));
        assert_eq!(c.join_mode, "auto");
        let c = CompanionSettings::from_backend(&serde_json::json!({"companion": {"join_mode": "hologram"}}));
        assert_eq!(c.join_mode, "auto");
        for m in JOIN_MODES {
            let c = CompanionSettings::from_backend(&serde_json::json!({"companion": {"join_mode": m}}));
            assert_eq!(c.join_mode, m);
        }
    }

    #[test]
    fn old_settings_files_without_auto_still_load() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        // written by v2: no "auto" anywhere, an explicit choice is kept
        fs::write(
            &path,
            r#"{"onboarding_done": true, "companion": {"join_policy": "calendar", "join_mode": "listen_local", "apps": {"zoom": "never"},
                "snooze_until": null, "ask_timeout_s": 30, "remind_consent": true, "calendar_ics_urls": [], "show_companion": true, "launch_at_login": true}}"#,
        )
        .unwrap();
        let s = load(&path);
        assert!(s.onboarding_done);
        assert_eq!(s.companion.join_mode, "listen_local");
        assert_eq!(s.companion.join_policy, "calendar");
        assert_eq!(s.companion.ask_timeout_s, 30);
        assert!(!dir.path().join("settings.json.bad").exists());
        // a companion section from before join_mode existed: the new default
        fs::write(&path, r#"{"companion": {"join_policy": "ask"}}"#).unwrap();
        assert_eq!(load(&path).companion.join_mode, "auto");
        // a garbled join mode does not throw the whole file away
        fs::write(&path, r#"{"backend_port": 8100, "companion": {"join_mode": ""}}"#).unwrap();
        let s = load(&path);
        assert_eq!(s.backend_port, 8100);
        assert_eq!(s.companion.join_mode, "auto");
        // and it round-trips
        let store = SettingsStore::open(path.clone());
        store.update(|s| s.companion.join_mode = "participant_bot".into()).unwrap();
        assert_eq!(load(&path).companion.join_mode, "participant_bot");
    }

    #[test]
    fn team_server_settings() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let store = SettingsStore::open(path.clone());
        assert!(store.get().runs_local_engine());
        let saved = store
            .update(|s| s.team_server = Some(TeamServer { url: " lumi.acme.com/ ".into(), token: " code123 ".into() }))
            .unwrap();
        let t = saved.team_server.clone().unwrap();
        assert_eq!(t.url, "https://lumi.acme.com");
        assert_eq!(t.token, "code123");
        assert_eq!(saved.backend_url(), "https://lumi.acme.com");
        assert_eq!(saved.token().as_deref(), Some("code123"));
        assert!(!saved.runs_local_engine(), "no engine on this computer with a team server");
        // persisted
        let reopened = SettingsStore::open(path.clone());
        assert_eq!(reopened.get().team_server, saved.team_server);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // bad input gets a friendly message; an empty address turns the team server off
        assert!(store.update(|s| s.team_server = Some(TeamServer { url: "ftp://x".into(), token: String::new() })).is_err());
        assert!(store.update(|s| s.team_server = Some(TeamServer { url: "lumi.acme.com".into(), token: "a b".into() })).is_err());
        let off = store.update(|s| s.team_server = Some(TeamServer { url: "  ".into(), token: "x".into() })).unwrap();
        assert_eq!(off.team_server, None);
        assert!(off.runs_local_engine());
        // an http address on the local network stays http
        let lan = store.update(|s| s.team_server = Some(TeamServer { url: "http://10.0.0.5:8000".into(), token: String::new() })).unwrap();
        assert_eq!(lan.backend_url(), "http://10.0.0.5:8000");
        assert_eq!(lan.token(), None);
        // files without the field load with no team server and updates on
        fs::write(&path, r#"{"backend_port": 8000}"#).unwrap();
        let s = load(&path);
        assert_eq!(s.team_server, None);
        assert!(s.auto_update);
    }

    #[test]
    fn local_engine_token() {
        let s = Settings::default();
        if std::env::var_os("MA_API_TOKEN").is_none() {
            assert_eq!(s.token_with_local(Some("local-tok")).as_deref(), Some("local-tok"));
            assert_eq!(s.token_with_local(None), None);
            // an external engine never gets the local token
            let ext = Settings { backend_mode: BackendMode::External, external_backend_url: "http://x:1".into(), ..Settings::default() };
            assert_eq!(ext.token_with_local(Some("local-tok")), None);
        }
        // an explicit MA_API_TOKEN (extra variables) wins: the sidecar is started with it too
        let mut s = Settings::default();
        s.extra_env.insert("MA_API_TOKEN".into(), "mine".into());
        assert_eq!(s.token_with_local(Some("local-tok")).as_deref(), Some("mine"));
    }

    #[test]
    fn snooze_and_pause() {
        use chrono::TimeZone;
        let now = chrono::Utc.with_ymd_and_hms(2026, 12, 23, 10, 0, 0).unwrap();
        let mut c = CompanionSettings::default();
        assert!(!c.is_paused(now));
        c.snooze_until = Some("2026-12-23T11:00:00Z".into());
        assert!(c.is_paused(now));
        c.snooze_until = Some("2026-12-23T11:00:00+01:00".into());
        assert!(!c.is_paused(now), "10:00Z is the end, not before it");
        c.snooze_until = Some("2026-12-23T10:30:00.123456".into());
        assert!(c.is_paused(now));
        c.snooze_until = Some("garbage".into());
        assert!(!c.is_paused(now));
        c.join_policy = "never".into();
        assert!(c.is_paused(now));
    }
}
