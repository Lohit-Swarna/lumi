//! Accounts and sign-in (docs/architecture/interfaces.md, "v4: Accounts and sign-in").
//!
//! "Continue with Google / GitHub / Microsoft / Claude": OAuth 2.0 authorization code + PKCE (S256)
//! with `state` (and `nonce` for the OpenID providers), in the system browser, back through a
//! loopback redirect; the ID token is validated against the provider's JWKS (Google, Microsoft,
//! Claude), or the account is read from GitHub's API with the new token (`github`). Refresh tokens stay in the OS keychain and never reach
//! the engine; the engine gets the identity and, for Google / Microsoft with calendar access, a
//! short-lived calendar access token (`PUT /api/account`), pushed again before it expires.
//!
//! - `pkce`, `jwt`, `discovery`, `oauth`, `loopback`, `provider`, `store`: the parts (no Tauri);
//! - `manager`: sign-in, calendar consent, refresh, sign-out (no Tauri; tested end to end);
//! - this file: the app's state, the engine sync loop and the Tauri commands.

pub mod discovery;
pub mod error;
pub mod github;
pub mod jwt;
pub mod loopback;
pub mod manager;
pub mod oauth;
pub mod pkce;
pub mod provider;
pub mod store;

#[cfg(test)]
mod e2e_tests;

use crate::api::Api;
use crate::AppState;
use error::{AuthError, ErrorCode};
use manager::{identity_payload, AuthManager, AuthView};
use provider::ProviderId;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use store::{Account, AccountsStore, KeyringStore};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Notify;

pub const ACCOUNT_EVENT: &str = "lumi://account";
const SYNC_INTERVAL: Duration = Duration::from_secs(30);

/// Tauri state: the manager plus what the engine sync loop needs.
pub struct Auth {
    pub manager: AuthManager,
    /// wakes the sync loop (sign-in, switch, sign-out, calendar step)
    pub kick: Notify,
    /// the engine has the current identity (reset when the engine restarts)
    pub pushed: AtomicBool,
}

fn env(k: &str) -> Option<String> {
    std::env::var(k).ok()
}

/// Build the manager from the app's folders and start the engine sync loop.
pub fn setup(app: &AppHandle) {
    let config_dir = app.path().app_config_dir().unwrap_or_default();
    let data_dir = app.path().app_data_dir().unwrap_or_else(|_| config_dir.clone());
    let overrides = provider::read_overrides(&config_dir.join("oauth.json"));
    let providers = provider::configured(&overrides, &env);
    let dev = provider::dev_build(&env);
    if providers.is_empty() {
        log::warn!("no sign-in provider is configured (LUMI_*_CLIENT_ID or oauth.json)");
    }
    let manager = AuthManager::new(
        providers,
        dev,
        AccountsStore::open(data_dir.join("accounts.json")),
        Arc::new(KeyringStore::new(store::KEYCHAIN_SERVICE)),
        manager::http_client(true),
    );
    app.manage(Auth { manager, kick: Notify::new(), pushed: AtomicBool::new(false) });
    spawn_sync(app.clone());
}

pub fn emit_view(app: &AppHandle) {
    if let Some(a) = app.try_state::<Auth>() {
        let _ = app.emit(ACCOUNT_EVENT, a.manager.view());
    }
}

/// Mark the engine's copy as stale and wake the sync loop.
pub fn changed(app: &AppHandle) {
    if let Some(a) = app.try_state::<Auth>() {
        a.pushed.store(false, Ordering::SeqCst);
        a.kick.notify_one();
    }
    emit_view(app);
}

fn engine(app: &AppHandle) -> Api {
    let st = app.state::<AppState>();
    Api::new(st.http.clone(), &st.settings.get())
}

fn backend_up(app: &AppHandle) -> bool {
    app.state::<AppState>().status.lock().unwrap().backend.up
}

/// Push the active identity (and a fresh calendar token) to the engine. `Ok(expiry)` of the
/// calendar token pushed (if any); `Err` when the engine did not take it (already logged).
#[allow(clippy::result_unit_err)]
pub async fn push(app: &AppHandle) -> Result<Option<i64>, ()> {
    let auth = app.state::<Auth>();
    let api = engine(app);
    let (account, cal) = auth.manager.active_with_calendar().await;
    let mut expiry = None;
    let result = match account {
        None => api.delete("/api/account").await.map(|_| ()),
        Some(a) => {
            let token = match cal {
                Some(Ok(t)) => Some(t),
                Some(Err(e)) => {
                    log::info!("calendar token not available ({})", e.to_ui());
                    if e.code == ErrorCode::Expired {
                        emit_view(app);
                    }
                    None
                }
                None => None,
            };
            expiry = token.as_ref().map(|t| t.expires_at);
            api.put("/api/account", &identity_payload(&a, token.as_ref())).await.map(|_| ())
        }
    };
    match result {
        Ok(()) => Ok(expiry),
        Err(e) => {
            log::info!("could not tell the engine who is signed in ({e})");
            Err(())
        }
    }
}

/// Every 30 s (or when kicked): when the engine is up and does not have the current identity, or the
/// calendar token is due, push. Calendar tokens are refreshed when less than 10 minutes are left.
fn spawn_sync(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut was_up = false;
        // expiry of the calendar token the engine has
        let mut engine_token_expiry: Option<i64> = None;
        loop {
            let up = backend_up(&app);
            let auth = app.state::<Auth>();
            if !up {
                auth.pushed.store(false, Ordering::SeqCst);
            } else {
                // a restarted engine has forgotten the identity
                if !was_up {
                    auth.pushed.store(false, Ordering::SeqCst);
                }
                let calendar_due = {
                    let f = auth.manager.accounts.get();
                    let granted = f.active_account().map(|a| a.calendar == store::CalendarAccess::Granted && !a.needs_sign_in).unwrap_or(false);
                    let left = engine_token_expiry.map(|e| e - manager::now_s()).unwrap_or(0);
                    granted && left < manager::REFRESH_MARGIN_S
                };
                let identity_due = !auth.pushed.load(Ordering::SeqCst);
                if identity_due || calendar_due {
                    if let Ok(exp) = push(&app).await {
                        auth.pushed.store(true, Ordering::SeqCst);
                        engine_token_expiry = exp;
                        if identity_due {
                            // the browser extension learns who is signed in from engine.json
                            crate::companion::refresh_account(&app).await;
                        }
                    }
                }
            }
            was_up = up;
            tokio::select! {
                _ = tokio::time::sleep(SYNC_INTERVAL) => {}
                _ = auth.kick.notified() => {}
            }
        }
    });
}

fn focus_after_browser(app: &AppHandle) {
    for label in [crate::commands::ONBOARDING_WINDOW, crate::MAIN_WINDOW] {
        if let Some(w) = app.get_webview_window(label) {
            if w.is_visible().unwrap_or(false) {
                let _ = w.unminimize();
                let _ = w.set_focus();
                return;
            }
        }
    }
}

fn opener(app: &AppHandle) -> impl Fn(&str) -> Result<(), String> + Send + Sync {
    let app = app.clone();
    move |url: &str| {
        use tauri_plugin_opener::OpenerExt;
        app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
    }
}

fn ui_err(e: AuthError) -> String {
    log::info!("sign-in: {}", e.to_ui());
    e.to_ui()
}

// ------------------------------------------------------------------ commands

#[tauri::command]
pub fn auth_state(app: AppHandle) -> AuthView {
    app.state::<Auth>().manager.view()
}

/// "Continue with …": opens the browser and waits (up to 5 minutes) for the answer.
#[tauri::command]
pub async fn auth_sign_in(app: AppHandle, provider: String) -> Result<Account, String> {
    let id = ProviderId::parse(&provider).ok_or_else(|| ui_err(AuthError::new(ErrorCode::Unavailable, "unknown provider")))?;
    let open = opener(&app);
    emit_view(&app);
    let r = app.state::<Auth>().manager.sign_in(id, &open).await;
    focus_after_browser(&app);
    let account = r.map_err(ui_err)?;
    changed(&app);
    Ok(account)
}

#[tauri::command]
pub fn auth_cancel(app: AppHandle) -> bool {
    let r = app.state::<Auth>().manager.cancel();
    emit_view(&app);
    r
}

/// "Let Lumi see your upcoming meetings": the separate calendar consent (Google, Microsoft).
#[tauri::command]
pub async fn auth_calendar_consent(app: AppHandle, account: Option<String>) -> Result<Account, String> {
    let auth = app.state::<Auth>();
    let id = account.or_else(|| auth.manager.accounts.get().active).ok_or_else(|| ui_err(AuthError::invalid("nobody is signed in")))?;
    let open = opener(&app);
    let r = auth.manager.calendar_consent(&id, &open).await;
    focus_after_browser(&app);
    let a = r.map_err(ui_err)?;
    changed(&app);
    Ok(a)
}

#[tauri::command]
pub fn auth_calendar_skip(app: AppHandle, account: Option<String>) -> Result<Account, String> {
    let auth = app.state::<Auth>();
    let id = account.or_else(|| auth.manager.accounts.get().active).ok_or_else(|| ui_err(AuthError::invalid("nobody is signed in")))?;
    let a = auth.manager.skip_calendar(&id).map_err(ui_err)?;
    changed(&app);
    Ok(a)
}

#[tauri::command]
pub fn auth_switch(app: AppHandle, account: String) -> Result<AuthView, String> {
    let auth = app.state::<Auth>();
    auth.manager.set_active(&account).map_err(ui_err)?;
    changed(&app);
    Ok(auth.manager.view())
}

#[tauri::command]
pub async fn auth_sign_out(app: AppHandle, account: String) -> Result<AuthView, String> {
    let auth = app.state::<Auth>();
    auth.manager.sign_out(&account).await.map_err(ui_err)?;
    changed(&app);
    Ok(auth.manager.view())
}

/// Development builds (or a build with no provider): skip sign-in.
#[tauri::command]
pub fn auth_continue_without_account(app: AppHandle) -> Result<AuthView, String> {
    let auth = app.state::<Auth>();
    auth.manager.continue_without_account().map_err(ui_err)?;
    changed(&app);
    Ok(auth.manager.view())
}

/// "Delete all my data": the engine deletes meetings, notes, memory and settings (and the
/// downloaded models with `models: true`); then every sign-in is revoked and forgotten and the
/// welcome starts again.
#[tauri::command]
pub async fn auth_delete_all_data(app: AppHandle, models: bool) -> Result<(), String> {
    let api = engine(&app);
    api.post_with_timeout("/api/account/delete-all-data", &serde_json::json!({ "models": models }), Duration::from_secs(120))
        .await
        .map_err(|e| ui_err(AuthError::new(ErrorCode::Engine, e)))?;
    let auth = app.state::<Auth>();
    auth.manager.forget_everything().await.map_err(ui_err)?;
    auth.pushed.store(true, Ordering::SeqCst); // the engine already forgot the identity
    crate::companion::refresh_account(&app).await;
    app.state::<AppState>()
        .settings
        .update(|s| {
            s.onboarding_done = false;
            s.onboarding_step = None;
            s.setup_started = false;
            if models {
                s.setup_profile = None;
            }
        })
        .map_err(|e| ui_err(AuthError::invalid(e)))?;
    emit_view(&app);
    crate::companion::set_visible(&app, false);
    if let Some(w) = app.get_webview_window(crate::MAIN_WINDOW) {
        let _ = w.hide();
    }
    crate::commands::show_onboarding(&app);
    Ok(())
}
