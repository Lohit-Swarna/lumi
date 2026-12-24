//! Auto-updates: release builds check GitHub Releases for a signed `latest.json` when Lumi starts
//! and once a day, download a newer version in the background and then offer "Update ready,
//! restart" on the orb (never in the middle of a meeting without asking).
//!
//! Build-time settings (env at `cargo build` / `tauri build`):
//! - `LUMI_UPDATE_OWNER`: GitHub owner (or `owner/repo`) whose releases are checked; the endpoint
//!   is `https://github.com/<OWNER>/lumi/releases/latest/download/latest.json`.
//! - `LUMI_UPDATER_PUBKEY`: the minisign public key (`tauri signer generate`) matching
//!   `TAURI_SIGNING_PRIVATE_KEY` in CI.
//!
//! Without both (dev builds), updates are off.

use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::UpdaterExt;

pub const UPDATE_OWNER: Option<&str> = option_env!("LUMI_UPDATE_OWNER");
pub const UPDATER_PUBKEY: Option<&str> = option_env!("LUMI_UPDATER_PUBKEY");
pub const CHECK_EVERY: Duration = Duration::from_secs(24 * 3600);
/// Wait after start, so the first check doesn't compete with starting the engine.
pub const FIRST_CHECK_AFTER: Duration = Duration::from_secs(45);

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct UpdaterConfig {
    pub enabled: bool,
    pub endpoint: Option<String>,
    #[serde(skip)]
    pub pubkey: Option<String>,
    /// why updates are off (for the About page and logs)
    pub reason: Option<String>,
}

fn valid_owner(o: &str) -> bool {
    let parts: Vec<&str> = o.split('/').collect();
    (1..=2).contains(&parts.len())
        && parts.iter().all(|p| !p.is_empty() && p.len() <= 100 && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.'))
}

/// The endpoint for an owner (`acme` → `acme/lumi`) or an `owner/repo`.
pub fn endpoint_for(owner: &str) -> String {
    let repo = if owner.contains('/') { owner.to_string() } else { format!("{owner}/lumi") };
    format!("https://github.com/{repo}/releases/latest/download/latest.json")
}

pub fn config_from(owner: Option<&str>, pubkey: Option<&str>) -> UpdaterConfig {
    let owner = owner.map(str::trim).filter(|o| !o.is_empty());
    let pubkey = pubkey.map(str::trim).filter(|k| !k.is_empty());
    let off = |reason: &str| UpdaterConfig { enabled: false, endpoint: None, pubkey: None, reason: Some(reason.into()) };
    match (owner, pubkey) {
        (_, None) => off("this build has no update key (development build)"),
        (None, _) => off("this build has no update address"),
        (Some(o), _) if !valid_owner(o) => off("the update address of this build is invalid"),
        (Some(o), Some(k)) => UpdaterConfig { enabled: true, endpoint: Some(endpoint_for(o)), pubkey: Some(k.to_string()), reason: None },
    }
}

pub fn config() -> UpdaterConfig {
    config_from(UPDATE_OWNER, UPDATER_PUBKEY)
}

/// The plugin, when this build can update (register it only then).
pub fn plugin<R: tauri::Runtime>() -> Option<tauri::plugin::TauriPlugin<R, tauri_plugin_updater::Config>> {
    let c = config();
    let key = c.pubkey.filter(|_| c.enabled)?;
    Some(tauri_plugin_updater::Builder::new().pubkey(key).build())
}

/// A downloaded update, waiting for "Restart".
struct Ready {
    update: tauri_plugin_updater::Update,
    bytes: Vec<u8>,
}

static READY: Mutex<Option<Ready>> = Mutex::new(None);

/// Version of the downloaded update, if one waits for a restart.
pub fn ready_version() -> Option<String> {
    READY.lock().ok()?.as_ref().map(|r| r.update.version.clone())
}

/// Check now; download a newer version and offer the restart. Returns the new version, if any.
pub async fn check_now(app: &AppHandle) -> Result<Option<String>, String> {
    let c = config();
    if !c.enabled {
        return Err(c.reason.unwrap_or_default());
    }
    if let Some(v) = ready_version() {
        return Ok(Some(v));
    }
    let url = url::Url::parse(c.endpoint.as_deref().unwrap_or_default()).map_err(|e| e.to_string())?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| e.to_string())?
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        log::info!("no update (this is {})", env!("CARGO_PKG_VERSION"));
        return Ok(None);
    };
    log::info!("downloading Lumi {}", update.version);
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    let version = update.version.clone();
    *READY.lock().unwrap() = Some(Ready { update, bytes });
    crate::companion::update_ready(app, &version);
    Ok(Some(version))
}

/// "Restart" on the update prompt: install and start the new version.
pub fn install_and_restart(app: &AppHandle) -> Result<(), String> {
    let ready = READY.lock().unwrap().take().ok_or("There's no update waiting.")?;
    log::info!("installing Lumi {}", ready.update.version);
    // stop capture and the engine cleanly first; the installer replaces the files
    app.state::<crate::AppState>().quitting.store(true, std::sync::atomic::Ordering::SeqCst);
    crate::shutdown_for_update(app);
    if let Err(e) = ready.update.install(&ready.bytes) {
        app.state::<crate::AppState>().quitting.store(false, std::sync::atomic::Ordering::SeqCst);
        return Err(format!("The update couldn't be installed: {e}"));
    }
    app.restart();
}

/// Check on start and then once a day (when the user didn't turn updates off).
pub fn spawn(app: AppHandle) {
    if !config().enabled {
        log::info!("updates are off: {}", config().reason.unwrap_or_default());
        return;
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK_AFTER).await;
        loop {
            if app.state::<crate::AppState>().settings.get().auto_update {
                match check_now(&app).await {
                    Ok(Some(v)) => log::info!("Lumi {v} is ready to install"),
                    Ok(None) => {}
                    Err(e) => log::warn!("update check failed: {e}"),
                }
            }
            tokio::time::sleep(CHECK_EVERY).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn off_without_a_key_or_owner() {
        let c = config_from(Some("acme"), None);
        assert!(!c.enabled);
        assert!(c.reason.unwrap().contains("development"));
        assert!(!config_from(None, Some("KEY")).enabled);
        assert!(!config_from(Some("  "), Some("KEY")).enabled);
        assert!(!config_from(Some("acme/lumi/x"), Some("KEY")).enabled);
        assert!(!config_from(Some("ac me"), Some("KEY")).enabled);
        // dev and test builds have neither
        if UPDATE_OWNER.is_none() || UPDATER_PUBKEY.is_none() {
            assert!(!config().enabled);
        }
    }

    #[test]
    fn endpoint_from_owner() {
        let c = config_from(Some("acme"), Some(" dW50cnVzdGVkIGNvbW1lbnQ6 "));
        assert!(c.enabled);
        assert_eq!(c.endpoint.as_deref(), Some("https://github.com/acme/lumi/releases/latest/download/latest.json"));
        assert_eq!(c.pubkey.as_deref(), Some("dW50cnVzdGVkIGNvbW1lbnQ6"));
        assert_eq!(endpoint_for("acme/lumi-desktop"), "https://github.com/acme/lumi-desktop/releases/latest/download/latest.json");
        // the key is never serialized (it is public, but the UI has no use for it)
        assert!(serde_json::to_value(&c).unwrap().get("pubkey").is_none());
    }
}
