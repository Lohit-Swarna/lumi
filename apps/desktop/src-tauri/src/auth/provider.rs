//! The sign-in providers (docs/architecture/interfaces.md, "v4: Accounts and sign-in"): Google,
//! GitHub, Microsoft and Claude. Google, Microsoft and Claude are OpenID Connect providers (ID token
//! checked against the JWKS); GitHub is plain OAuth 2.0 (PKCE S256 + client secret) and Lumi reads
//! who signed in from GitHub's REST API (`/user`, `/user/emails`).
//!
//! Client IDs come, in this order, from `oauth.json` in the app config dir (developer override),
//! the process environment, and the build environment (`option_env!`, set by the release CI). A
//! provider without a client ID is hidden.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderId {
    Google,
    GitHub,
    Microsoft,
    Claude,
}

impl ProviderId {
    /// Display order: Google and GitHub first (as in eigen), then Microsoft and Claude.
    pub const ALL: [ProviderId; 4] = [ProviderId::Google, ProviderId::GitHub, ProviderId::Microsoft, ProviderId::Claude];

    pub fn as_str(self) -> &'static str {
        match self {
            ProviderId::Google => "google",
            ProviderId::GitHub => "github",
            ProviderId::Microsoft => "microsoft",
            ProviderId::Claude => "claude",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|p| p.as_str() == s)
    }

    pub fn display_name(self) -> &'static str {
        match self {
            ProviderId::Google => "Google",
            ProviderId::GitHub => "GitHub",
            ProviderId::Microsoft => "Microsoft",
            ProviderId::Claude => "Claude",
        }
    }

    /// Google and Microsoft can share calendars; GitHub and Claude have none.
    pub fn has_calendar(self) -> bool {
        matches!(self, ProviderId::Google | ProviderId::Microsoft)
    }
}

/// How the token endpoint wants its body.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TokenBody {
    Form,
    Json,
}

/// How Lumi learns who signed in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProviderKind {
    /// OpenID Connect: discovery document, ID token checked against the JWKS
    Oidc,
    /// GitHub: no discovery and no ID token; the identity comes from `GET {api_base}/user`
    GitHub,
}

pub const GITHUB_AUTHORIZE: &str = "https://github.com/login/oauth/authorize";
pub const GITHUB_TOKEN: &str = "https://github.com/login/oauth/access_token";
pub const GITHUB_API: &str = "https://api.github.com";

/// What the ID token's `iss` must be.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum IssuerRule {
    /// one of these exact strings
    Exact(Vec<String>),
    /// Microsoft's multi-tenant issuer: `{tenantid}` is the token's `tid` claim
    TenantTemplate(String),
}

#[derive(Clone, Debug)]
pub struct ProviderConfig {
    pub id: ProviderId,
    pub kind: ProviderKind,
    /// GitHub's REST API (`https://api.github.com`); unused for OpenID providers
    pub api_base: String,
    /// the `issuer` the discovery document must name
    pub discovery_issuer: String,
    pub discovery_url: String,
    pub issuer_rule: IssuerRule,
    /// endpoints fixed by the contract (used instead of the discovery document's)
    pub authorize_endpoint: Option<String>,
    pub token_endpoint: Option<String>,
    /// revocation endpoint when the discovery document has none (Google)
    pub revoke_fallback: Option<String>,
    pub scopes: Vec<String>,
    pub calendar_scopes: Vec<String>,
    /// scope sent with a refresh for a calendar token (Microsoft needs the resource scope)
    pub calendar_refresh_scope: Option<String>,
    pub sign_in_params: Vec<(String, String)>,
    pub calendar_params: Vec<(String, String)>,
    /// `127.0.0.1` (Google, GitHub, Claude) or `localhost` (Microsoft)
    pub redirect_host: String,
    pub token_body: TokenBody,
    pub client_id: String,
    pub client_secret: Option<String>,
    /// tests only: plain http to 127.0.0.1 / localhost endpoints
    pub allow_http_loopback: bool,
}

fn s(v: &[&str]) -> Vec<String> {
    v.iter().map(|x| x.to_string()).collect()
}

fn p(v: &[(&str, &str)]) -> Vec<(String, String)> {
    v.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
}

/// "View events on calendars you own": read-only, and only calendars the person owns. Lumi reads the primary
/// calendar alone (services/api/app/companion/calendar_providers.py), so the broader
/// `calendar.events.readonly` (every calendar, shared ones too) is more than it needs, and Google's review asks
/// for the narrowest scope.
pub const GOOGLE_CALENDAR_SCOPE: &str = "https://www.googleapis.com/auth/calendar.events.owned.readonly";

impl ProviderConfig {
    /// The production configuration of a provider with the given client.
    pub fn production(id: ProviderId, client_id: String, client_secret: Option<String>) -> Self {
        match id {
            ProviderId::Google => Self {
                id,
                kind: ProviderKind::Oidc,
                api_base: String::new(),
                discovery_issuer: "https://accounts.google.com".into(),
                discovery_url: "https://accounts.google.com/.well-known/openid-configuration".into(),
                issuer_rule: IssuerRule::Exact(s(&["https://accounts.google.com", "accounts.google.com"])),
                authorize_endpoint: None,
                token_endpoint: None,
                revoke_fallback: Some("https://oauth2.googleapis.com/revoke".into()),
                scopes: s(&["openid", "email", "profile"]),
                // incremental: the new grant includes the earlier scopes (include_granted_scopes);
                // `openid` so the answer carries an ID token and the account can be checked
                calendar_scopes: s(&["openid", GOOGLE_CALENDAR_SCOPE]),
                calendar_refresh_scope: None,
                // access_type=offline: a refresh token, so sign-out can revoke it and the calendar
                // step can extend it
                sign_in_params: p(&[("access_type", "offline"), ("prompt", "select_account")]),
                calendar_params: p(&[("include_granted_scopes", "true"), ("access_type", "offline"), ("prompt", "consent")]),
                redirect_host: "127.0.0.1".into(),
                token_body: TokenBody::Form,
                client_id,
                client_secret,
                allow_http_loopback: false,
            },
            // GitHub OAuth App, web flow with PKCE (S256). GitHub needs the client secret for the code
            // exchange; it accepts a loopback redirect on any port when the app's callback URL is
            // `http://127.0.0.1/callback`. Tokens of OAuth Apps do not expire and come without a
            // refresh token; Lumi keeps the token in the keychain only to revoke it at sign-out.
            ProviderId::GitHub => Self {
                id,
                kind: ProviderKind::GitHub,
                api_base: GITHUB_API.into(),
                discovery_issuer: String::new(),
                discovery_url: String::new(),
                issuer_rule: IssuerRule::Exact(vec![]),
                authorize_endpoint: Some(GITHUB_AUTHORIZE.into()),
                token_endpoint: Some(GITHUB_TOKEN.into()),
                revoke_fallback: None,
                // the profile (id, login, name, picture) and the verified email addresses; nothing
                // about repositories
                scopes: s(&["read:user", "user:email"]),
                calendar_scopes: vec![],
                calendar_refresh_scope: None,
                sign_in_params: p(&[("prompt", "select_account")]),
                calendar_params: vec![],
                redirect_host: "127.0.0.1".into(),
                token_body: TokenBody::Form,
                client_id,
                client_secret,
                allow_http_loopback: false,
            },
            ProviderId::Microsoft => Self {
                id,
                kind: ProviderKind::Oidc,
                api_base: String::new(),
                discovery_issuer: "https://login.microsoftonline.com/{tenantid}/v2.0".into(),
                discovery_url: "https://login.microsoftonline.com/common/v2.0/.well-known/openid-configuration".into(),
                issuer_rule: IssuerRule::TenantTemplate("https://login.microsoftonline.com/{tenantid}/v2.0".into()),
                authorize_endpoint: None,
                token_endpoint: None,
                revoke_fallback: None,
                scopes: s(&["openid", "email", "profile", "offline_access", "User.Read"]),
                calendar_scopes: s(&["openid", "offline_access", "Calendars.Read"]),
                calendar_refresh_scope: Some("offline_access Calendars.Read".into()),
                sign_in_params: p(&[("prompt", "select_account")]),
                calendar_params: vec![],
                redirect_host: "localhost".into(),
                token_body: TokenBody::Form,
                client_id,
                client_secret: None,
                allow_http_loopback: false,
            },
            ProviderId::Claude => Self {
                id,
                kind: ProviderKind::Oidc,
                api_base: String::new(),
                discovery_issuer: "https://identity.anthropic.com/users".into(),
                discovery_url: "https://identity.anthropic.com/users/.well-known/openid-configuration".into(),
                issuer_rule: IssuerRule::Exact(s(&["https://identity.anthropic.com/users"])),
                authorize_endpoint: Some("https://auth.claude.com/oauth/authorize".into()),
                token_endpoint: Some("https://auth.claude.com/v1/oauth/token".into()),
                revoke_fallback: None,
                scopes: s(&["openid", "email", "profile", "offline_access"]),
                calendar_scopes: vec![],
                calendar_refresh_scope: None,
                sign_in_params: vec![],
                calendar_params: vec![],
                redirect_host: "127.0.0.1".into(),
                token_body: TokenBody::Json,
                client_id,
                client_secret: None,
                allow_http_loopback: false,
            },
        }
    }

    pub fn has_calendar(&self) -> bool {
        !self.calendar_scopes.is_empty()
    }
}

/// One entry of `oauth.json`.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct ClientEntry {
    #[serde(default)]
    pub client_id: String,
    #[serde(default)]
    pub client_secret: Option<String>,
}

fn build_env(id: ProviderId) -> (Option<&'static str>, Option<&'static str>) {
    match id {
        ProviderId::Google => (option_env!("LUMI_GOOGLE_CLIENT_ID"), option_env!("LUMI_GOOGLE_CLIENT_SECRET")),
        ProviderId::GitHub => (option_env!("LUMI_GITHUB_CLIENT_ID"), option_env!("LUMI_GITHUB_CLIENT_SECRET")),
        ProviderId::Microsoft => (option_env!("LUMI_MICROSOFT_CLIENT_ID"), None),
        ProviderId::Claude => (option_env!("LUMI_CLAUDE_CLIENT_ID"), None),
    }
}

fn env_names(id: ProviderId) -> (&'static str, Option<&'static str>) {
    match id {
        ProviderId::Google => ("LUMI_GOOGLE_CLIENT_ID", Some("LUMI_GOOGLE_CLIENT_SECRET")),
        ProviderId::GitHub => ("LUMI_GITHUB_CLIENT_ID", Some("LUMI_GITHUB_CLIENT_SECRET")),
        ProviderId::Microsoft => ("LUMI_MICROSOFT_CLIENT_ID", None),
        ProviderId::Claude => ("LUMI_CLAUDE_CLIENT_ID", None),
    }
}

fn clean(v: Option<String>) -> Option<String> {
    v.map(|x| x.trim().to_string()).filter(|x| !x.is_empty())
}

/// Read `oauth.json` (missing or invalid file: no overrides).
pub fn read_overrides(path: &Path) -> HashMap<String, ClientEntry> {
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_else(|e| {
            log::warn!("oauth.json is not valid ({e}); ignoring it");
            HashMap::new()
        }),
        Err(_) => HashMap::new(),
    }
}

/// The configured providers, in display order. `env` looks up a runtime environment variable.
pub fn configured(overrides: &HashMap<String, ClientEntry>, env: &dyn Fn(&str) -> Option<String>) -> Vec<ProviderConfig> {
    let mut out = vec![];
    for id in ProviderId::ALL {
        let (built_id, built_secret) = build_env(id);
        let (id_var, secret_var) = env_names(id);
        let file = overrides.get(id.as_str());
        let client_id = clean(file.map(|f| f.client_id.clone()))
            .or_else(|| clean(env(id_var)))
            .or_else(|| clean(built_id.map(String::from)));
        let Some(client_id) = client_id else { continue };
        let secret = if matches!(id, ProviderId::Google | ProviderId::GitHub) {
            clean(file.and_then(|f| f.client_secret.clone()))
                .or_else(|| secret_var.and_then(|v| clean(env(v))))
                .or_else(|| clean(built_secret.map(String::from)))
        } else {
            None
        };
        if id == ProviderId::GitHub && secret.is_none() {
            // GitHub refuses the code exchange without the client secret: hide the button
            log::warn!("GitHub sign-in needs LUMI_GITHUB_CLIENT_SECRET as well as the client ID; not showing it");
            continue;
        }
        out.push(ProviderConfig::production(id, client_id, secret));
    }
    out
}

/// Development build: `debug_assertions`, or `LUMI_DEV` set to anything but `0`/empty.
pub fn dev_build(env: &dyn Fn(&str) -> Option<String>) -> bool {
    cfg!(debug_assertions) || env("LUMI_DEV").map(|v| !v.is_empty() && v != "0").unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env_of(pairs: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
        move |k| pairs.iter().find(|(a, _)| *a == k).map(|(_, b)| b.to_string())
    }

    #[test]
    fn providers_without_client_ids_are_hidden() {
        // build-time env is not set in tests (unless the developer exported it): only runtime env counts here
        let got = configured(&HashMap::new(), &env_of(&[("LUMI_MICROSOFT_CLIENT_ID", "ms-1")]));
        let ids: Vec<_> = got.iter().map(|p| p.id).collect();
        assert!(ids.contains(&ProviderId::Microsoft));
        let ms = got.iter().find(|p| p.id == ProviderId::Microsoft).unwrap();
        assert_eq!(ms.client_id, "ms-1");
        assert_eq!(ms.redirect_host, "localhost");
        assert!(ms.client_secret.is_none());
        if option_env!("LUMI_GOOGLE_CLIENT_ID").is_none() {
            assert!(!ids.contains(&ProviderId::Google));
        }
    }

    #[test]
    fn oauth_json_wins_over_the_environment() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("oauth.json");
        std::fs::write(&path, r#"{"google": {"client_id": " file-id ", "client_secret": "file-secret"}, "claude": {"client_id": ""}}"#).unwrap();
        let o = read_overrides(&path);
        let got = configured(&o, &env_of(&[("LUMI_GOOGLE_CLIENT_ID", "env-id"), ("LUMI_CLAUDE_CLIENT_ID", "claude-env")]));
        let g = got.iter().find(|p| p.id == ProviderId::Google).unwrap();
        assert_eq!(g.client_id, "file-id");
        assert_eq!(g.client_secret.as_deref(), Some("file-secret"));
        // an empty value in the file falls through to the environment
        let c = got.iter().find(|p| p.id == ProviderId::Claude).unwrap();
        assert_eq!(c.client_id, "claude-env");
        // order is google, github, microsoft, claude
        let order: Vec<_> = got.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(order.first(), Some(&"google"));
    }

    #[test]
    fn broken_oauth_json_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("oauth.json");
        std::fs::write(&path, "{not json").unwrap();
        assert!(read_overrides(&path).is_empty());
        assert!(read_overrides(&dir.path().join("missing.json")).is_empty());
    }

    #[test]
    fn contract_values() {
        let g = ProviderConfig::production(ProviderId::Google, "g".into(), Some("sec".into()));
        assert_eq!(g.scopes.join(" "), "openid email profile");
        assert!(g.calendar_scopes.contains(&GOOGLE_CALENDAR_SCOPE.to_string()));
        assert!(g.calendar_params.contains(&("include_granted_scopes".into(), "true".into())));
        assert!(g.calendar_params.contains(&("access_type".into(), "offline".into())));
        assert!(g.calendar_params.contains(&("prompt".into(), "consent".into())));
        assert_eq!(g.redirect_host, "127.0.0.1");
        assert_eq!(g.token_body, TokenBody::Form);
        assert_eq!(g.revoke_fallback.as_deref(), Some("https://oauth2.googleapis.com/revoke"));

        let m = ProviderConfig::production(ProviderId::Microsoft, "m".into(), Some("ignored".into()));
        assert_eq!(m.scopes.join(" "), "openid email profile offline_access User.Read");
        assert!(m.calendar_scopes.contains(&"Calendars.Read".to_string()));
        assert!(m.client_secret.is_none(), "Microsoft public clients send no secret");
        assert!(m.revoke_fallback.is_none());

        let c = ProviderConfig::production(ProviderId::Claude, "c".into(), None);
        assert_eq!(c.scopes.join(" "), "openid email profile offline_access");
        assert!(!c.has_calendar());
        assert_eq!(c.token_body, TokenBody::Json);
        assert_eq!(c.authorize_endpoint.as_deref(), Some("https://auth.claude.com/oauth/authorize"));
        assert_eq!(c.token_endpoint.as_deref(), Some("https://auth.claude.com/v1/oauth/token"));
        assert_eq!(c.discovery_issuer, "https://identity.anthropic.com/users");
    }

    #[test]
    fn dev_flag() {
        let off = env_of(&[("LUMI_DEV", "0")]);
        let on = env_of(&[("LUMI_DEV", "1")]);
        assert!(dev_build(&on));
        assert_eq!(dev_build(&off), cfg!(debug_assertions));
        assert_eq!(ProviderId::parse("microsoft"), Some(ProviderId::Microsoft));
        assert_eq!(ProviderId::parse("github"), Some(ProviderId::GitHub));
        assert_eq!(ProviderId::parse("gitlab"), None);
    }

    #[test]
    fn github_contract_values() {
        let g = ProviderConfig::production(ProviderId::GitHub, "Iv1.abc".into(), Some("sec".into()));
        assert_eq!(g.kind, ProviderKind::GitHub);
        assert_eq!(g.authorize_endpoint.as_deref(), Some("https://github.com/login/oauth/authorize"));
        assert_eq!(g.token_endpoint.as_deref(), Some("https://github.com/login/oauth/access_token"));
        assert_eq!(g.api_base, "https://api.github.com");
        assert_eq!(g.scopes.join(" "), "read:user user:email");
        assert!(!g.scopes.iter().any(|s| s.contains("repo")), "sign-in never asks for repositories");
        assert!(!g.has_calendar());
        assert!(!ProviderId::GitHub.has_calendar());
        assert_eq!(g.redirect_host, "127.0.0.1");
        assert_eq!(g.token_body, TokenBody::Form);
        assert_eq!(g.client_secret.as_deref(), Some("sec"));
        assert_eq!(serde_json::to_string(&ProviderId::GitHub).unwrap(), "\"github\"");
        assert_eq!(ProviderId::GitHub.display_name(), "GitHub");
    }

    #[test]
    fn github_needs_its_secret_and_comes_second() {
        let without = configured(&HashMap::new(), &env_of(&[("LUMI_GITHUB_CLIENT_ID", "gh-1")]));
        if option_env!("LUMI_GITHUB_CLIENT_SECRET").is_none() {
            assert!(!without.iter().any(|p| p.id == ProviderId::GitHub), "no secret: no GitHub button");
        }
        let with = configured(
            &HashMap::new(),
            &env_of(&[("LUMI_GITHUB_CLIENT_ID", "gh-1"), ("LUMI_GITHUB_CLIENT_SECRET", "gh-secret"), ("LUMI_GOOGLE_CLIENT_ID", "g-1"), ("LUMI_CLAUDE_CLIENT_ID", "c-1")]),
        );
        let order: Vec<_> = with.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(&order[..2], &["google", "github"]);
        let gh = with.iter().find(|p| p.id == ProviderId::GitHub).unwrap();
        assert_eq!(gh.client_id, "gh-1");
        assert_eq!(gh.client_secret.as_deref(), Some("gh-secret"));
        // oauth.json works for GitHub too
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("oauth.json");
        std::fs::write(&path, r#"{"github": {"client_id": "file-gh", "client_secret": "file-sec"}}"#).unwrap();
        let got = configured(&read_overrides(&path), &env_of(&[]));
        let gh = got.iter().find(|p| p.id == ProviderId::GitHub).unwrap();
        assert_eq!((gh.client_id.as_str(), gh.client_secret.as_deref()), ("file-gh", Some("file-sec")));
    }
}
