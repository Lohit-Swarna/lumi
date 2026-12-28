//! The sign-in manager: runs sign-ins and the calendar consent step, keeps refresh tokens in the
//! keychain and calendar access tokens in memory, and refreshes them one at a time per account.
//!
//! Refresh rules (all providers; Claude and Microsoft rotate refresh tokens):
//! - one refresh per account at a time (a per-account async lock); a caller that waited for the lock
//!   first looks at the cache again, so a rotated-out token is never used twice;
//! - a new refresh token in the answer replaces the stored one before the access token is used;
//! - network errors, HTTP 5xx and 429 are retried twice (after 1 s and 3 s) with the same refresh
//!   token; `invalid_grant` is never retried: the account is marked "sign in again".

use super::discovery::{Cache, Endpoints};
use super::error::{AuthError, AuthResult, ErrorCode};
use super::github;
use super::jwt::{self, Claims, Expect, KeyLookup};
use super::loopback::{Callback, Loopback, SIGN_IN_TIMEOUT};
use super::oauth::{self, TokenResponse};
use super::pkce::AuthRequest;
use super::provider::{ProviderConfig, ProviderId, ProviderKind};
use super::store::{account_id, Account, AccountsFile, AccountsStore, CalendarAccess, MemoryStore, SecretStore};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::oneshot;

/// Calendar tokens are refreshed when less than this is left (Google/Microsoft tokens last an
/// hour, so about every 50 minutes).
pub const REFRESH_MARGIN_S: i64 = 10 * 60;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccessToken {
    pub token: String,
    /// seconds since the Unix epoch
    pub expires_at: i64,
}

pub type Clock = Arc<dyn Fn() -> i64 + Send + Sync>;
pub type Opener<'a> = &'a (dyn Fn(&str) -> Result<(), String> + Send + Sync);

#[derive(Clone, Debug, Serialize)]
pub struct ProviderView {
    pub id: ProviderId,
    pub name: &'static str,
    pub calendar: bool,
}

/// What the UI shows (no secrets).
#[derive(Clone, Debug, Serialize)]
pub struct AuthView {
    pub providers: Vec<ProviderView>,
    pub dev: bool,
    /// "Continue without an account" is offered (development builds; or no provider configured)
    pub can_skip: bool,
    pub accounts: Vec<Account>,
    pub active: Option<String>,
    pub without_account: bool,
    pub signing_in: bool,
    /// set when the keychain could not be used this session (Linux without a keyring)
    pub keychain_warning: Option<String>,
}

/// Secrets in the keychain; if the keychain is not available, kept in memory for this session and
/// a warning is shown.
struct Secrets {
    primary: Arc<dyn SecretStore>,
    fallback: MemoryStore,
    warning: Mutex<Option<String>>,
}

impl Secrets {
    fn note(&self, e: &AuthError) {
        log::warn!("keychain: {}", e.detail);
        *self.warning.lock().unwrap() = Some(e.detail.clone());
    }
    fn get(&self, id: &str) -> AuthResult<Option<String>> {
        if let Some(v) = self.fallback.get(id)? {
            return Ok(Some(v));
        }
        match self.primary.get(id) {
            Ok(v) => Ok(v),
            Err(e) if e.code == ErrorCode::Keychain => {
                self.note(&e);
                Ok(None)
            }
            Err(e) => Err(e),
        }
    }
    fn set(&self, id: &str, v: &str) -> AuthResult<()> {
        match self.primary.set(id, v) {
            Ok(()) => {
                let _ = self.fallback.delete(id);
                Ok(())
            }
            Err(e) if e.code == ErrorCode::Keychain => {
                self.note(&e);
                self.fallback.set(id, v)
            }
            Err(e) => Err(e),
        }
    }
    fn delete(&self, id: &str) -> AuthResult<()> {
        let _ = self.fallback.delete(id);
        match self.primary.delete(id) {
            Err(e) if e.code == ErrorCode::Keychain => {
                self.note(&e);
                Ok(())
            }
            other => other,
        }
    }
}

pub struct AuthManager {
    pub providers: Vec<ProviderConfig>,
    pub dev: bool,
    pub accounts: AccountsStore,
    http: reqwest::Client,
    cache: Cache,
    secrets: Arc<Secrets>,
    pending: Mutex<Option<oneshot::Sender<()>>>,
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    tokens: Mutex<HashMap<String, AccessToken>>,
    pub timeout: Duration,
    pub retry_delays: Vec<Duration>,
    pub clock: Clock,
}

pub fn now_s() -> i64 {
    chrono::Utc::now().timestamp()
}

pub fn iso(ts: i64) -> String {
    chrono::DateTime::from_timestamp(ts, 0).map(|d| d.format("%Y-%m-%dT%H:%M:%SZ").to_string()).unwrap_or_default()
}

pub fn http_client(https_only: bool) -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(concat!("Lumi/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(15))
        .https_only(https_only)
        .build()
        .expect("http client")
}

impl AuthManager {
    pub fn new(providers: Vec<ProviderConfig>, dev: bool, accounts: AccountsStore, secrets: Arc<dyn SecretStore>, http: reqwest::Client) -> Self {
        Self {
            providers,
            dev,
            accounts,
            http,
            cache: Cache::default(),
            secrets: Arc::new(Secrets { primary: secrets, fallback: MemoryStore::default(), warning: Mutex::new(None) }),
            pending: Mutex::new(None),
            locks: Mutex::new(HashMap::new()),
            tokens: Mutex::new(HashMap::new()),
            timeout: SIGN_IN_TIMEOUT,
            retry_delays: vec![Duration::from_secs(1), Duration::from_secs(3)],
            clock: Arc::new(now_s),
        }
    }

    pub fn provider(&self, id: ProviderId) -> AuthResult<&ProviderConfig> {
        self.providers
            .iter()
            .find(|p| p.id == id)
            .ok_or_else(|| AuthError::new(ErrorCode::Unavailable, format!("{} sign-in is not set up in this copy of Lumi", id.display_name())))
    }

    pub fn can_skip(&self) -> bool {
        self.dev || self.providers.is_empty()
    }

    pub fn view(&self) -> AuthView {
        let f = self.accounts.get();
        AuthView {
            providers: self.providers.iter().map(|p| ProviderView { id: p.id, name: p.id.display_name(), calendar: p.has_calendar() }).collect(),
            dev: self.dev,
            can_skip: self.can_skip(),
            accounts: f.accounts,
            active: f.active,
            without_account: f.without_account,
            signing_in: self.pending.lock().unwrap().is_some(),
            keychain_warning: self.secrets.warning.lock().unwrap().clone(),
        }
    }

    // ------------------------------------------------------------------ secrets (blocking calls)
    async fn secret_get(&self, id: &str) -> AuthResult<Option<String>> {
        let (s, id) = (self.secrets.clone(), id.to_string());
        tokio::task::spawn_blocking(move || s.get(&id)).await.map_err(|e| AuthError::keychain(e.to_string()))?
    }
    async fn secret_set(&self, id: &str, v: &str) -> AuthResult<()> {
        let (s, id, v) = (self.secrets.clone(), id.to_string(), v.to_string());
        tokio::task::spawn_blocking(move || s.set(&id, &v)).await.map_err(|e| AuthError::keychain(e.to_string()))?
    }
    async fn secret_delete(&self, id: &str) -> AuthResult<()> {
        let (s, id) = (self.secrets.clone(), id.to_string());
        tokio::task::spawn_blocking(move || s.delete(&id)).await.map_err(|e| AuthError::keychain(e.to_string()))?
    }

    // ------------------------------------------------------------------ browser round trip
    /// Cancel a sign-in that waits for the browser (the window was closed, or "Cancel").
    pub fn cancel(&self) -> bool {
        self.pending.lock().unwrap().take().map(|tx| tx.send(()).is_ok()).unwrap_or(false)
    }

    fn begin(&self) -> oneshot::Receiver<()> {
        let (tx, rx) = oneshot::channel();
        // a new attempt replaces (and cancels) one that still waits
        if let Some(old) = self.pending.lock().unwrap().replace(tx) {
            let _ = old.send(());
        }
        rx
    }

    fn end(&self) {
        let mut g = self.pending.lock().unwrap();
        if g.as_ref().map(|tx| tx.is_closed()).unwrap_or(false) {
            *g = None;
        }
    }

    /// Open the browser at the provider and wait for the code. Returns the token answer.
    async fn round_trip(
        &self,
        p: &ProviderConfig,
        ep: &Endpoints,
        scopes: &[String],
        params: &[(String, String)],
        login_hint: Option<&str>,
        open: Opener<'_>,
    ) -> AuthResult<(TokenResponse, AuthRequest)> {
        let req = AuthRequest::new();
        let lb = Loopback::bind(&p.redirect_host).await?;
        let redirect = lb.redirect_uri();
        let url = oauth::authorize_url(&ep.authorize, p, scopes, params, &req, &redirect, login_hint);
        let rx = self.begin();
        if let Err(e) = open(&url) {
            self.cancel();
            return Err(AuthError::invalid(format!("could not open the browser: {e}")));
        }
        let cb = lb.wait(&req.state, self.timeout, rx).await;
        // this attempt is over: forget its cancel handle (unless a newer attempt replaced it)
        self.end();
        let code = match cb? {
            Callback::Code(c) => c,
            Callback::Error { error, .. } if error == "access_denied" => {
                return Err(AuthError::new(ErrorCode::Denied, "permission was not given"))
            }
            Callback::Error { error, .. } => return Err(AuthError::invalid(format!("the provider answered {error}"))),
        };
        let tok = oauth::exchange_code(&self.http, p, &ep.token, &code, &req, &redirect).await?;
        Ok((tok, req))
    }

    async fn validate_id_token(&self, p: &ProviderConfig, ep: &Endpoints, token: &str, nonce: Option<&str>) -> AuthResult<Claims> {
        let now = (self.clock)();
        let expect = Expect { issuer: &p.issuer_rule, client_id: &p.client_id, nonce, now };
        let jwks = self.cache.jwks(&self.http, &ep.jwks, false, p.allow_http_loopback).await?;
        match jwt::validate(token, &jwks, &expect) {
            Ok(c) => Ok(c),
            Err(Err(e)) => Err(e),
            Err(Ok(KeyLookup::NotFound)) => {
                // keys rotate: fetch the JWKS once more
                let jwks = self.cache.jwks(&self.http, &ep.jwks, true, p.allow_http_loopback).await?;
                match jwt::validate(token, &jwks, &expect) {
                    Ok(c) => Ok(c),
                    Err(Err(e)) => Err(e),
                    Err(Ok(_)) => Err(AuthError::invalid("ID token was signed by an unknown key")),
                }
            }
        }
    }

    fn cache_token(&self, id: &str, t: &TokenResponse) -> AccessToken {
        let a = AccessToken { token: t.access_token.clone(), expires_at: (self.clock)() + t.expires_in.unwrap_or(3600).clamp(60, 24 * 3600) };
        self.tokens.lock().unwrap().insert(id.to_string(), a.clone());
        a
    }

    // ------------------------------------------------------------------ sign-in
    pub async fn sign_in(&self, provider: ProviderId, open: Opener<'_>) -> AuthResult<Account> {
        let p = self.provider(provider)?.clone();
        let ep = self.cache.endpoints(&self.http, &p).await?;
        let (tok, req) = self.round_trip(&p, &ep, &p.scopes, &p.sign_in_params, None, open).await?;
        let (sub, email, name, picture, secret) = match p.kind {
            ProviderKind::Oidc => {
                let id_token = tok.id_token.as_deref().ok_or_else(|| AuthError::invalid("the provider sent no ID token"))?;
                let claims = self.validate_id_token(&p, &ep, id_token, Some(&req.nonce)).await?;
                let email = claims.best_email();
                let name = claims.name.clone().filter(|n| !n.trim().is_empty()).or_else(|| claims.given_name.clone()).unwrap_or_else(|| email.clone());
                let picture = claims.picture.clone().filter(|u| u.starts_with("https://")).unwrap_or_default();
                (claims.sub, email, name, picture, tok.refresh_token.clone())
            }
            ProviderKind::GitHub => {
                // no ID token: ask GitHub who the new token belongs to
                let u = github::identity(&self.http, &p, &tok.access_token).await?;
                // the token itself is kept only to revoke it at sign-out (it does not expire)
                (u.id, u.email, u.name, u.avatar, Some(tok.access_token.clone()))
            }
        };
        let id = account_id(provider, &sub);
        if let Some(secret) = &secret {
            self.secret_set(&id, secret).await?;
        }
        let account = Account {
            id: id.clone(),
            provider,
            sub,
            email,
            name: name.trim().chars().take(200).collect(),
            picture,
            calendar: if p.has_calendar() { CalendarAccess::NotAsked } else { CalendarAccess::None },
            added_at: iso((self.clock)()),
            needs_sign_in: false,
        };
        self.accounts.update(|f| f.upsert_active(account))?;
        Ok(self.accounts.get().get(&id).cloned().expect("just saved"))
    }

    /// The separate calendar step (Google, Microsoft): incremental consent for read-only calendar access.
    pub async fn calendar_consent(&self, account: &str, open: Opener<'_>) -> AuthResult<Account> {
        let a = self.accounts.get().get(account).cloned().ok_or_else(|| AuthError::invalid("unknown account"))?;
        let p = self.provider(a.provider)?.clone();
        if !p.has_calendar() {
            return Err(AuthError::new(ErrorCode::Unavailable, "this account has no calendar"));
        }
        let ep = self.cache.endpoints(&self.http, &p).await?;
        let (tok, req) = self.round_trip(&p, &ep, &p.calendar_scopes, &p.calendar_params, Some(&a.email), open).await?;
        let id_token = tok.id_token.as_deref().ok_or_else(|| AuthError::invalid("the provider sent no ID token"))?;
        let claims = self.validate_id_token(&p, &ep, id_token, Some(&req.nonce)).await?;
        if claims.sub != a.sub {
            return Err(AuthError::invalid("a different account was chosen in the browser"));
        }
        let lock = self.lock_for(account);
        let _g = lock.lock().await;
        if let Some(rt) = &tok.refresh_token {
            self.secret_set(account, rt).await?;
        } else if self.secret_get(account).await?.is_none() {
            return Err(AuthError::invalid("the provider sent no lasting permission"));
        }
        self.cache_token(account, &tok);
        self.accounts.update(|f| {
            if let Some(x) = f.accounts.iter_mut().find(|x| x.id == account) {
                x.calendar = CalendarAccess::Granted;
                x.needs_sign_in = false;
            }
        })?;
        Ok(self.accounts.get().get(account).cloned().expect("exists"))
    }

    pub fn skip_calendar(&self, account: &str) -> AuthResult<Account> {
        self.accounts.update(|f| {
            if let Some(x) = f.accounts.iter_mut().find(|x| x.id == account && x.calendar != CalendarAccess::None) {
                x.calendar = CalendarAccess::Skipped;
            }
        })?;
        self.tokens.lock().unwrap().remove(account);
        self.accounts.get().get(account).cloned().ok_or_else(|| AuthError::invalid("unknown account"))
    }

    pub fn set_active(&self, account: &str) -> AuthResult<()> {
        self.accounts.update(|f| {
            if f.get(account).is_some() {
                f.active = Some(account.to_string());
                Ok(())
            } else {
                Err(AuthError::invalid("unknown account"))
            }
        })?
    }

    pub fn continue_without_account(&self) -> AuthResult<()> {
        if !self.can_skip() {
            return Err(AuthError::new(ErrorCode::Unavailable, "sign-in is required"));
        }
        self.accounts.update(|f| {
            f.without_account = true;
        })
    }

    // ------------------------------------------------------------------ tokens
    fn lock_for(&self, account: &str) -> Arc<tokio::sync::Mutex<()>> {
        self.locks.lock().unwrap().entry(account.to_string()).or_default().clone()
    }

    fn fresh_cached(&self, account: &str) -> Option<AccessToken> {
        let now = (self.clock)();
        self.tokens.lock().unwrap().get(account).filter(|t| t.expires_at - now > REFRESH_MARGIN_S).cloned()
    }

    /// A calendar access token with at least 10 minutes left (refreshing when needed).
    pub async fn calendar_token(&self, account: &str) -> AuthResult<AccessToken> {
        let a = self.accounts.get().get(account).cloned().ok_or_else(|| AuthError::invalid("unknown account"))?;
        if a.calendar != CalendarAccess::Granted {
            return Err(AuthError::new(ErrorCode::Unavailable, "calendar access was not given"));
        }
        if let Some(t) = self.fresh_cached(account) {
            return Ok(t);
        }
        let lock = self.lock_for(account);
        let _g = lock.lock().await;
        if let Some(t) = self.fresh_cached(account) {
            return Ok(t); // another caller refreshed while we waited
        }
        let p = self.provider(a.provider)?.clone();
        let tok = self.refresh_locked(&p, &a, p.calendar_refresh_scope.as_deref()).await?;
        Ok(self.cache_token(account, &tok))
    }

    /// Refresh with the stored refresh token; the caller holds the account's lock.
    async fn refresh_locked(&self, p: &ProviderConfig, a: &Account, scope: Option<&str>) -> AuthResult<TokenResponse> {
        let rt = self.secret_get(&a.id).await?.ok_or_else(|| {
            AuthError::new(ErrorCode::Expired, "no saved sign-in on this computer")
        });
        let rt = match rt {
            Ok(rt) => rt,
            Err(e) => {
                self.mark_needs_sign_in(&a.id);
                return Err(e);
            }
        };
        let ep = self.cache.endpoints(&self.http, p).await?;
        let mut attempt = 0;
        loop {
            match oauth::refresh(&self.http, p, &ep.token, &rt, scope).await {
                Ok(t) => {
                    if let Some(new) = t.refresh_token.as_deref().filter(|n| !n.is_empty() && *n != rt) {
                        // rotation: the old one is now spent; keep the new one before anything else
                        self.secret_set(&a.id, new).await?;
                    }
                    if let Some(idt) = &t.id_token {
                        match self.validate_id_token(p, &ep, idt, None).await {
                            Ok(c) if c.sub != a.sub => return Err(AuthError::invalid("the refreshed sign-in is for another account")),
                            Ok(_) => {}
                            Err(e) => log::info!("refreshed ID token not accepted ({}); keeping the account", e.detail),
                        }
                    }
                    return Ok(t);
                }
                Err(e) if e.code == ErrorCode::Network && attempt < self.retry_delays.len() => {
                    tokio::time::sleep(self.retry_delays[attempt]).await;
                    attempt += 1;
                }
                Err(e) => {
                    if e.code == ErrorCode::Expired {
                        self.mark_needs_sign_in(&a.id);
                    }
                    return Err(e);
                }
            }
        }
    }

    fn mark_needs_sign_in(&self, account: &str) {
        self.tokens.lock().unwrap().remove(account);
        let _ = self.accounts.update(|f| {
            if let Some(x) = f.accounts.iter_mut().find(|x| x.id == account) {
                x.needs_sign_in = true;
            }
        });
    }

    // ------------------------------------------------------------------ sign-out and deletion
    async fn forget(&self, a: &Account) {
        let lock = self.lock_for(&a.id);
        let _g = lock.lock().await;
        if let Ok(Some(rt)) = self.secret_get(&a.id).await {
            if let Ok(p) = self.provider(a.provider) {
                // Microsoft has no revocation endpoint: forgetting the token is all there is
                match self.cache.endpoints(&self.http, p).await {
                    Ok(Endpoints { revoke: Some(url), .. }) if p.kind == ProviderKind::GitHub => {
                        github::revoke(&self.http, p, &url, &rt).await;
                    }
                    Ok(Endpoints { revoke: Some(url), .. }) => {
                        oauth::revoke(&self.http, p, &url, &rt).await;
                    }
                    Ok(_) => {}
                    Err(e) => log::info!("sign-out: could not look up {} ({})", p.id.as_str(), e.detail),
                }
            }
        }
        if let Err(e) = self.secret_delete(&a.id).await {
            log::warn!("sign-out: could not remove the saved sign-in ({})", e.detail);
        }
        self.tokens.lock().unwrap().remove(&a.id);
    }

    pub async fn sign_out(&self, account: &str) -> AuthResult<AccountsFile> {
        let a = self.accounts.get().get(account).cloned().ok_or_else(|| AuthError::invalid("unknown account"))?;
        self.forget(&a).await;
        self.accounts.update(|f| {
            f.remove(account);
        })?;
        Ok(self.accounts.get())
    }

    /// "Delete all my data": revoke and forget every account, then remove `accounts.json`.
    pub async fn forget_everything(&self) -> AuthResult<()> {
        self.cancel();
        for a in self.accounts.get().accounts {
            self.forget(&a).await;
        }
        self.accounts.clear()
    }

    /// The active account and, when calendar access was given, a fresh calendar token.
    pub async fn active_with_calendar(&self) -> (Option<Account>, Option<AuthResult<AccessToken>>) {
        let Some(a) = self.accounts.get().active_account().cloned() else { return (None, None) };
        if a.calendar != CalendarAccess::Granted || a.needs_sign_in {
            return (Some(a), None);
        }
        let t = self.calendar_token(&a.id).await;
        let a = self.accounts.get().get(&a.id).cloned().unwrap_or(a);
        (Some(a), Some(t))
    }

    #[cfg(test)]
    pub fn secrets_for_test(&self, id: &str) -> Option<String> {
        self.secrets.get(id).ok().flatten()
    }

    #[cfg(test)]
    pub fn set_jwks_min_refetch(&mut self, d: Duration) {
        self.cache.min_refetch = d;
    }

    #[cfg(test)]
    pub fn expire_cached(&self, id: &str) {
        if let Some(t) = self.tokens.lock().unwrap().get_mut(id) {
            t.expires_at = 0;
        }
    }
}

/// The body of `PUT /api/account`.
pub fn identity_payload(a: &Account, calendar: Option<&AccessToken>) -> serde_json::Value {
    serde_json::json!({
        "provider": a.provider,
        "sub": a.sub,
        "email": a.email,
        "name": a.name,
        "picture": a.picture,
        "calendar": calendar.map(|t| serde_json::json!({
            "provider": a.provider,
            "access_token": t.token,
            "expires_at": iso(t.expires_at),
        })),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_times() {
        assert_eq!(iso(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso(1_800_000_000), "2027-01-15T08:00:00Z");
    }

    #[test]
    fn payload_never_has_a_refresh_token() {
        let a = Account {
            id: "google:1".into(),
            provider: ProviderId::Google,
            sub: "1".into(),
            email: "p@example.com".into(),
            name: "Priya".into(),
            picture: String::new(),
            calendar: CalendarAccess::Granted,
            added_at: String::new(),
            needs_sign_in: false,
        };
        let v = identity_payload(&a, Some(&AccessToken { token: "at".into(), expires_at: 1_800_000_000 }));
        assert_eq!(v["provider"], "google");
        assert_eq!(v["calendar"]["access_token"], "at");
        assert_eq!(v["calendar"]["provider"], "google");
        assert_eq!(v["calendar"]["expires_at"], "2027-01-15T08:00:00Z");
        assert!(!v.to_string().contains("refresh"));
        assert!(identity_payload(&a, None)["calendar"].is_null());
    }
}
