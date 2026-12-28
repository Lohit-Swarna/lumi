//! OpenID Connect discovery documents and JWKS, fetched at run time and cached in memory.

use super::error::{AuthError, AuthResult};
use super::jwt::Jwks;
use super::provider::{ProviderConfig, ProviderKind};
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const DISCOVERY_TTL: Duration = Duration::from_secs(24 * 3600);
const JWKS_TTL: Duration = Duration::from_secs(6 * 3600);
/// A token signed by an unknown key fetches the JWKS again, at most this often.
const JWKS_MIN_REFETCH: Duration = Duration::from_secs(60);
const MAX_DOC_BYTES: usize = 512 * 1024;

#[derive(Clone, Debug, Deserialize)]
pub struct Discovery {
    pub issuer: String,
    pub authorization_endpoint: String,
    pub token_endpoint: String,
    pub jwks_uri: String,
    #[serde(default)]
    pub revocation_endpoint: Option<String>,
}

/// The endpoints Lumi uses for one provider.
#[derive(Clone, Debug)]
pub struct Endpoints {
    pub authorize: String,
    pub token: String,
    pub jwks: String,
    pub revoke: Option<String>,
}

/// An endpoint must be https (tests: http to a loopback host).
pub fn check_endpoint(url: &str, allow_http_loopback: bool) -> AuthResult<url::Url> {
    let u = url::Url::parse(url).map_err(|_| AuthError::invalid("endpoint is not a URL"))?;
    let loopback = matches!(u.host_str(), Some("127.0.0.1") | Some("localhost") | Some("[::1]"));
    match u.scheme() {
        "https" => Ok(u),
        "http" if allow_http_loopback && loopback => Ok(u),
        _ => Err(AuthError::invalid("endpoint is not https")),
    }
}

pub struct Cache {
    docs: Mutex<HashMap<String, (Discovery, Instant)>>,
    jwks: Mutex<HashMap<String, (Jwks, Instant)>>,
    pub min_refetch: Duration,
}

impl Default for Cache {
    fn default() -> Self {
        Self { docs: Mutex::default(), jwks: Mutex::default(), min_refetch: JWKS_MIN_REFETCH }
    }
}

async fn get_json<T: for<'de> Deserialize<'de>>(http: &reqwest::Client, url: &str) -> AuthResult<T> {
    let r = http.get(url).header("Accept", "application/json").send().await?;
    if !r.status().is_success() {
        return Err(AuthError::network(format!("HTTP {}", r.status().as_u16())));
    }
    let bytes = r.bytes().await?;
    if bytes.len() > MAX_DOC_BYTES {
        return Err(AuthError::invalid("document too large"));
    }
    serde_json::from_slice(&bytes).map_err(|_| AuthError::invalid("document is not valid JSON"))
}

impl Cache {
    pub async fn discovery(&self, http: &reqwest::Client, p: &ProviderConfig) -> AuthResult<Discovery> {
        if let Some((d, at)) = self.docs.lock().unwrap().get(&p.discovery_url) {
            if at.elapsed() < DISCOVERY_TTL {
                return Ok(d.clone());
            }
        }
        check_endpoint(&p.discovery_url, p.allow_http_loopback)?;
        let d: Discovery = get_json(http, &p.discovery_url).await?;
        if d.issuer != p.discovery_issuer {
            return Err(AuthError::invalid("discovery document names another issuer"));
        }
        check_endpoint(&d.jwks_uri, p.allow_http_loopback)?;
        self.docs.lock().unwrap().insert(p.discovery_url.clone(), (d.clone(), Instant::now()));
        Ok(d)
    }

    pub async fn endpoints(&self, http: &reqwest::Client, p: &ProviderConfig) -> AuthResult<Endpoints> {
        if p.kind == ProviderKind::GitHub {
            return github_endpoints(p);
        }
        let d = self.discovery(http, p).await?;
        let authorize = p.authorize_endpoint.clone().unwrap_or(d.authorization_endpoint);
        let token = p.token_endpoint.clone().unwrap_or(d.token_endpoint);
        check_endpoint(&authorize, p.allow_http_loopback)?;
        check_endpoint(&token, p.allow_http_loopback)?;
        let revoke = d
            .revocation_endpoint
            .filter(|r| check_endpoint(r, p.allow_http_loopback).is_ok())
            .or_else(|| p.revoke_fallback.clone());
        Ok(Endpoints { authorize, token, jwks: d.jwks_uri, revoke })
    }

    /// The JWKS; `fresh` forces a new fetch (unknown `kid`), rate-limited.
    pub async fn jwks(&self, http: &reqwest::Client, uri: &str, fresh: bool, allow_http_loopback: bool) -> AuthResult<Jwks> {
        if let Some((k, at)) = self.jwks.lock().unwrap().get(uri) {
            let age = at.elapsed();
            if age < JWKS_TTL && (!fresh || age < self.min_refetch) {
                return Ok(k.clone());
            }
        }
        check_endpoint(uri, allow_http_loopback)?;
        let k: Jwks = get_json(http, uri).await?;
        self.jwks.lock().unwrap().insert(uri.to_string(), (k.clone(), Instant::now()));
        Ok(k)
    }
}

/// GitHub publishes no discovery document: fixed endpoints, no JWKS, and "Delete an app token"
/// (`DELETE {api}/applications/{client_id}/token`) to revoke at sign-out.
fn github_endpoints(p: &ProviderConfig) -> AuthResult<Endpoints> {
    let authorize = p.authorize_endpoint.clone().ok_or_else(|| AuthError::invalid("no authorize endpoint"))?;
    let token = p.token_endpoint.clone().ok_or_else(|| AuthError::invalid("no token endpoint"))?;
    check_endpoint(&authorize, p.allow_http_loopback)?;
    check_endpoint(&token, p.allow_http_loopback)?;
    check_endpoint(&p.api_base, p.allow_http_loopback)?;
    let mut revoke = url::Url::parse(&p.api_base).map_err(|_| AuthError::invalid("endpoint is not a URL"))?;
    revoke
        .path_segments_mut()
        .map_err(|_| AuthError::invalid("endpoint is not a URL"))?
        .pop_if_empty()
        .extend(["applications", p.client_id.as_str(), "token"]);
    Ok(Endpoints { authorize, token, jwks: String::new(), revoke: Some(revoke.to_string()) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_rules() {
        assert!(check_endpoint("https://accounts.google.com/o/oauth2/v2/auth", false).is_ok());
        assert!(check_endpoint("http://accounts.google.com/x", false).is_err());
        assert!(check_endpoint("http://127.0.0.1:9/x", false).is_err());
        assert!(check_endpoint("http://127.0.0.1:9/x", true).is_ok());
        assert!(check_endpoint("http://evil.test/x", true).is_err());
        assert!(check_endpoint("file:///etc/passwd", true).is_err());
        assert!(check_endpoint("not a url", true).is_err());
    }

    #[tokio::test]
    async fn github_needs_no_discovery() {
        use super::super::provider::ProviderId;
        let p = ProviderConfig::production(ProviderId::GitHub, "Ov23li/x".into(), Some("s".into()));
        // no network: the endpoints are fixed
        let http = reqwest::Client::builder().no_proxy().build().unwrap();
        let ep = Cache::default().endpoints(&http, &p).await.unwrap();
        assert_eq!(ep.authorize, "https://github.com/login/oauth/authorize");
        assert_eq!(ep.token, "https://github.com/login/oauth/access_token");
        // the client id is one path segment, escaped
        assert_eq!(ep.revoke.as_deref(), Some("https://api.github.com/applications/Ov23li%2Fx/token"));
        assert!(ep.jwks.is_empty());
    }
}
