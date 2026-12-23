//! Desktop settings, persisted as JSON in the app config dir (`settings.json`).
//!
//! These are settings of the desktop app itself (ports, URLs, which services to manage, audio
//! devices). Assistant settings (bot name, models, language...) live in the backend and are edited
//! in the dashboard through `GET|PUT /api/settings`.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

pub const DEFAULT_PORT: u16 = 8000;
pub const DEFAULT_OLLAMA_URL: &str = "http://127.0.0.1:11434";
pub const DEFAULT_SEARXNG_URL: &str = "http://127.0.0.1:8080";
pub const DEFAULT_MODEL: &str = "qwen3:4b";

/// How the backend is provided.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum BackendMode {
    /// Run the bundled `meetmind-api` sidecar (default, no Python needed).
    #[default]
    Sidecar,
    /// Run `docker compose up -d` in a MeetMind checkout (`docker_compose_dir`).
    Docker,
    /// Use a backend that is already running at `external_backend_url`.
    External,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Settings {
    pub backend_mode: BackendMode,
    /// Port of the local backend (sidecar mode and docker mode).
    pub backend_port: u16,
    /// Backend URL in external mode, e.g. `http://192.168.1.20:8000`.
    pub external_backend_url: String,
    pub ollama_url: String,
    pub searxng_url: String,
    /// Backend data directory (`MA_DATA_DIR`). `None` = `<app data dir>/data`.
    pub data_dir: Option<String>,
    /// MeetMind checkout that contains `docker-compose.yml` (docker mode).
    pub docker_compose_dir: Option<String>,
    /// Start the services when the app starts.
    pub start_services_on_launch: bool,
    /// Start `ollama serve` when Ollama is installed but not running.
    pub manage_ollama: bool,
    /// Launch MeetMind AI when the user logs in (tauri-plugin-autostart).
    pub autostart: bool,
    /// Start hidden in the tray.
    pub start_minimized: bool,
    /// Open the dashboard in the window as soon as the backend is healthy.
    pub auto_open_dashboard: bool,
    pub input_device: Option<String>,
    pub output_device: Option<String>,
    /// Model offered by the "Pull model" button when the backend does not report one.
    pub default_model: String,
    /// Extra `MA_*` variables for the sidecar (advanced).
    pub extra_env: BTreeMap<String, String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            backend_mode: BackendMode::Sidecar,
            backend_port: DEFAULT_PORT,
            external_backend_url: String::new(),
            ollama_url: DEFAULT_OLLAMA_URL.into(),
            searxng_url: DEFAULT_SEARXNG_URL.into(),
            data_dir: None,
            docker_compose_dir: None,
            start_services_on_launch: true,
            manage_ollama: true,
            autostart: false,
            start_minimized: false,
            auto_open_dashboard: true,
            input_device: None,
            output_device: None,
            default_model: DEFAULT_MODEL.into(),
            extra_env: BTreeMap::new(),
        }
    }
}

impl Settings {
    /// Base URL of the backend the window and health checks use (no trailing slash).
    pub fn backend_url(&self) -> String {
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

    /// Normalise and check user input. Returns a human readable error.
    pub fn validate(&mut self) -> Result<(), String> {
        if self.backend_port < 1024 {
            return Err("Backend port must be between 1024 and 65535".into());
        }
        for (label, value) in [("Ollama URL", &mut self.ollama_url), ("SearXNG URL", &mut self.searxng_url)] {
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
            return Err("Docker mode needs the folder of a MeetMind checkout".into());
        }
        for opt in [&mut self.data_dir, &mut self.docker_compose_dir, &mut self.input_device, &mut self.output_device] {
            if opt.as_deref().map(|s| s.trim().is_empty()).unwrap_or(false) {
                *opt = None;
            }
        }
        if self.default_model.trim().is_empty() {
            self.default_model = DEFAULT_MODEL.into();
        }
        for key in self.extra_env.keys() {
            if !key.starts_with("MA_") || !key.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_') {
                return Err(format!("Extra variable '{key}' must look like MA_SOMETHING"));
            }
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
            Ok(s) => s,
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
        let mut f = fs::File::create(&tmp)?;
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
        assert_eq!(s.default_model, "qwen3:4b");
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
            })
            .unwrap();
        assert_eq!(saved.ollama_url, "http://localhost:11434");
        assert_eq!(saved.output_device, None);
        let reopened = SettingsStore::open(path);
        assert_eq!(reopened.get(), saved);
        assert_eq!(reopened.get().backend_url(), "http://127.0.0.1:8123");
    }

    #[test]
    fn partial_and_unknown_fields_are_tolerated() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, r#"{"backend_port": 9001, "future_field": 1}"#).unwrap();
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
            ..Settings::default()
        };
        s.validate().unwrap();
        assert_eq!(s.backend_url(), "http://10.0.0.2:8000");
    }

    #[test]
    fn mode_serializes_snake_case() {
        let s = Settings { backend_mode: BackendMode::External, ..Settings::default() };
        let v = serde_json::to_value(&s).unwrap();
        assert_eq!(v["backend_mode"], "external");
    }
}
