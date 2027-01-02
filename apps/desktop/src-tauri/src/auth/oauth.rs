//! OAuth 2.0 requests: the authorization URL, the token endpoint (code exchange and refresh) and
//! token revocation (RFC 7009).

use super::error::{AuthError, AuthResult, ErrorCode};
use super::pkce::AuthRequest;
use super::provider::{ProviderConfig, ProviderKind, TokenBody};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::time::Duration;

#[derive(Clone, Debug, Default, Deserialize)]
pub struct TokenResponse {
    pub access_token: String,
    #[serde(default)]
    pub token_type: Option<String>,
    #[serde(default)]
    pub expires_in: Option<i64>,
    #[serde(default)]
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub id_token: Option<String>,
    #[serde(default)]
    pub scope: Option<String>,
}

/// The URL the browser opens.
pub fn authorize_url(
    endpoint: &str,
    p: &ProviderConfig,
    scopes: &[String],
    extra: &[(String, String)],
    req: &AuthRequest,
    redirect_uri: &str,
    login_hint: Option<&str>,
) -> String {
    let mut u = url::Url::parse(endpoint).expect("checked endpoint");
    {
        let mut q = u.query_pairs_mut();
        q.append_pair("response_type", "code")
            .append_pair("client_id", &p.client_id)
            .append_pair("redirect_uri", redirect_uri)
            .append_pair("scope", &scopes.join(" "))
            .append_pair("state", &req.state)
            .append_pair("code_challenge", &req.challenge)
            .append_pair("code_challenge_method", "S256");
        if p.kind == ProviderKind::Oidc {
            // GitHub has no ID token, so no nonce
            q.append_pair("nonce", &req.nonce);
        }
        for (k, v) in extra {
            q.append_pair(k, v);
        }
        if let Some(h) = login_hint.filter(|h| !h.is_empty()) {
            q.append_pair("login_hint", h);
        }
    }
    u.to_string()
}

/// One call to the token endpoint. 5xx, 429 and connection problems are `Network` (worth a retry);
/// `invalid_grant` is `Expired` (sign in again); anything else is `Invalid`.
pub async fn token_call(http: &reqwest::Client, p: &ProviderConfig, endpoint: &str, mut params: Vec<(&'static str, String)>) -> AuthResult<TokenResponse> {
    params.push(("client_id", p.client_id.clone()));
    if let Some(secret) = &p.client_secret {
        params.push(("client_secret", secret.clone()));
    }
    let rb = http.post(endpoint).header("Accept", "application/json");
    let rb = match p.token_body {
        TokenBody::Form => rb.form(&params),
        TokenBody::Json => {
            let m: Map<String, Value> = params.into_iter().map(|(k, v)| (k.to_string(), Value::String(v))).collect();
            rb.json(&Value::Object(m))
        }
    };
    let r = rb.timeout(Duration::from_secs(30)).send().await?;
    let status = r.status().as_u16();
    let text = r.text().await?;
    // GitHub answers a refused code with HTTP 200 and `{"error": "bad_verification_code", …}`
    let ok_with_error = (200..300).contains(&status)
        && serde_json::from_str::<Value>(&text).ok().and_then(|v| v.get("error").and_then(|e| e.as_str()).map(String::from)).is_some();
    if (200..300).contains(&status) && !ok_with_error {
        let t: TokenResponse = serde_json::from_str(&text).map_err(|_| AuthError::invalid("token answer is not valid"))?;
        if t.access_token.is_empty() {
            return Err(AuthError::invalid("token answer has no access token"));
        }
        if let Some(tt) = &t.token_type {
            if !tt.eq_ignore_ascii_case("bearer") {
                return Err(AuthError::invalid(format!("unexpected token type {tt}")));
            }
        }
        return Ok(t);
    }
    let err = serde_json::from_str::<Value>(&text).ok();
    let code = err.as_ref().and_then(|v| v.get("error")).and_then(|v| v.as_str()).unwrap_or("").to_string();
    if !ok_with_error && (status >= 500 || status == 429) {
        return Err(AuthError::network(format!("token endpoint HTTP {status}")));
    }
    if code == "invalid_grant" || code == "bad_refresh_token" {
        return Err(AuthError::new(ErrorCode::Expired, "the saved sign-in was refused (invalid_grant)"));
    }
    Err(AuthError::invalid(format!("token endpoint HTTP {status}{}", if code.is_empty() { String::new() } else { format!(" ({code})") })))
}

/// Exchange the authorization code.
pub async fn exchange_code(http: &reqwest::Client, p: &ProviderConfig, endpoint: &str, code: &str, req: &AuthRequest, redirect_uri: &str) -> AuthResult<TokenResponse> {
    let mut params = vec![
        ("grant_type", "authorization_code".to_string()),
        ("code", code.to_string()),
        ("redirect_uri", redirect_uri.to_string()),
        ("code_verifier", req.verifier.clone()),
    ];
    if p.token_body == TokenBody::Json {
        // Claude's token endpoint also expects the request's state
        params.push(("state", req.state.clone()));
    }
    token_call(http, p, endpoint, params).await
}

pub async fn refresh(http: &reqwest::Client, p: &ProviderConfig, endpoint: &str, refresh_token: &str, scope: Option<&str>) -> AuthResult<TokenResponse> {
    let mut params = vec![("grant_type", "refresh_token".to_string()), ("refresh_token", refresh_token.to_string())];
    if let Some(s) = scope {
        params.push(("scope", s.to_string()));
    }
    token_call(http, p, endpoint, params).await
}

/// Revoke a refresh token (best effort; RFC 7009 form body, then JSON if the server refuses the
/// form). Returns whether the server confirmed.
pub async fn revoke(http: &reqwest::Client, p: &ProviderConfig, endpoint: &str, token: &str) -> bool {
    let params = [("token", token.to_string()), ("client_id", p.client_id.clone()), ("token_type_hint", "refresh_token".to_string())];
    let form = http.post(endpoint).timeout(Duration::from_secs(10)).form(&params).send().await;
    match form {
        Ok(r) if r.status().is_success() => true,
        Ok(r) if matches!(r.status().as_u16(), 400 | 415) && p.token_body == TokenBody::Json => {
            let body = serde_json::json!({"token": token, "client_id": p.client_id});
            matches!(http.post(endpoint).timeout(Duration::from_secs(10)).json(&body).send().await, Ok(r) if r.status().is_success())
        }
        Ok(r) => {
            log::info!("sign-out: {} did not confirm revocation (HTTP {})", p.id.as_str(), r.status().as_u16());
            false
        }
        Err(e) => {
            log::info!("sign-out: could not reach {} to revoke ({})", p.id.as_str(), crate::health::short_error(&e.without_url()));
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::provider::ProviderId;
    use super::*;

    #[test]
    fn authorize_url_has_every_parameter() {
        let p = ProviderConfig::production(ProviderId::Google, "cid.apps".into(), Some("s".into()));
        let req = AuthRequest::new();
        let url = authorize_url("https://accounts.google.com/o/oauth2/v2/auth", &p, &p.calendar_scopes, &p.calendar_params, &req, "http://127.0.0.1:5555/callback", Some("priya@example.com"));
        let u = url::Url::parse(&url).unwrap();
        let q: std::collections::HashMap<_, _> = u.query_pairs().into_owned().collect();
        assert_eq!(q["response_type"], "code");
        assert_eq!(q["client_id"], "cid.apps");
        assert_eq!(q["redirect_uri"], "http://127.0.0.1:5555/callback");
        assert_eq!(q["code_challenge_method"], "S256");
        assert_eq!(q["code_challenge"], req.challenge);
        assert_eq!(q["state"], req.state);
        assert_eq!(q["nonce"], req.nonce);
        assert_eq!(q["include_granted_scopes"], "true");
        assert_eq!(q["login_hint"], "priya@example.com");
        assert!(q["scope"].contains("calendar.events.owned.readonly"));
        assert!(!url.contains(&req.verifier), "the verifier never leaves the app before the token call");
        assert!(!url.contains("client_secret"));
    }

    #[test]
    fn github_authorize_url_has_pkce_but_no_nonce() {
        let p = ProviderConfig::production(ProviderId::GitHub, "Ov23li".into(), Some("secret".into()));
        let req = AuthRequest::new();
        let url = authorize_url("https://github.com/login/oauth/authorize", &p, &p.scopes, &p.sign_in_params, &req, "http://127.0.0.1:5555/callback", None);
        let u = url::Url::parse(&url).unwrap();
        let q: std::collections::HashMap<_, _> = u.query_pairs().into_owned().collect();
        assert_eq!(u.host_str(), Some("github.com"));
        assert_eq!(q["client_id"], "Ov23li");
        assert_eq!(q["redirect_uri"], "http://127.0.0.1:5555/callback");
        assert_eq!(q["scope"], "read:user user:email");
        assert_eq!(q["code_challenge_method"], "S256");
        assert_eq!(q["state"], req.state);
        assert_eq!(q["prompt"], "select_account");
        assert!(!q.contains_key("nonce"));
        assert!(!url.contains("secret"), "the client secret is only ever sent to the token endpoint");
    }
}
