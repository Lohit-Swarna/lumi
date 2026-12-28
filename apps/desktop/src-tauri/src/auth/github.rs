//! GitHub sign-in: who signed in (REST API `GET /user` and `GET /user/emails`) and sign-out
//! ("Delete an app token", `DELETE /applications/{client_id}/token`).
//!
//! GitHub is OAuth 2.0 without OpenID Connect, so there is no ID token to check. The access token
//! comes straight from GitHub's token endpoint over https in exchange for a code that only this run
//! of Lumi can redeem (PKCE S256 + `state` + the loopback listener), and `/user` is asked with it.
//! The account is keyed by GitHub's numeric user id, which never changes (a login can be renamed).
//! Only a verified address is used as the email.

use super::error::{AuthError, AuthResult, ErrorCode};
use super::provider::ProviderConfig;
use serde::Deserialize;
use std::time::Duration;

const API_VERSION: &str = "2022-11-28";
const MAX_BODY: usize = 256 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GitHubIdentity {
    /// GitHub's numeric user id, as text
    pub id: String,
    pub login: String,
    pub name: String,
    /// a verified address (the primary one when it is verified), or empty
    pub email: String,
    /// `https://avatars.githubusercontent.com/…`, or empty
    pub avatar: String,
}

#[derive(Deserialize)]
struct User {
    id: u64,
    login: String,
    #[serde(default)]
    name: Option<String>,
    /// the public profile address (GitHub only lets people show a verified one)
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    avatar_url: Option<String>,
}

#[derive(Deserialize)]
struct Email {
    email: String,
    #[serde(default)]
    primary: bool,
    #[serde(default)]
    verified: bool,
}

fn get(http: &reqwest::Client, url: &str, token: &str) -> reqwest::RequestBuilder {
    http.get(url)
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", API_VERSION)
        .timeout(Duration::from_secs(20))
}

async fn get_json<T: for<'de> Deserialize<'de>>(http: &reqwest::Client, url: &str, token: &str) -> AuthResult<T> {
    let r = get(http, url, token).send().await?;
    let status = r.status().as_u16();
    if status >= 500 || status == 429 {
        return Err(AuthError::network(format!("GitHub HTTP {status}")));
    }
    if status == 401 {
        return Err(AuthError::invalid("GitHub did not accept the new sign-in (HTTP 401)"));
    }
    if !(200..300).contains(&status) {
        return Err(AuthError::invalid(format!("GitHub HTTP {status}")));
    }
    let bytes = r.bytes().await?;
    if bytes.len() > MAX_BODY {
        return Err(AuthError::invalid("GitHub answer too large"));
    }
    serde_json::from_slice(&bytes).map_err(|_| AuthError::invalid("GitHub answer is not valid"))
}

fn api(p: &ProviderConfig, path: &str) -> String {
    format!("{}{path}", p.api_base.trim_end_matches('/'))
}

/// The best address: the primary one if verified, else the first verified one.
fn pick_email(emails: &[Email]) -> Option<String> {
    emails
        .iter()
        .find(|e| e.primary && e.verified)
        .or_else(|| emails.iter().find(|e| e.verified))
        .map(|e| e.email.trim().to_string())
        .filter(|e| e.contains('@'))
}

/// Who signed in.
pub async fn identity(http: &reqwest::Client, p: &ProviderConfig, token: &str) -> AuthResult<GitHubIdentity> {
    let u: User = get_json(http, &api(p, "/user"), token).await?;
    if u.id == 0 || u.login.trim().is_empty() {
        return Err(AuthError::invalid("GitHub sent no account"));
    }
    // `/user/emails` needs the user:email scope; if it fails, fall back to the public address
    let email = match get_json::<Vec<Email>>(http, &api(p, "/user/emails"), token).await {
        Ok(list) => pick_email(&list),
        Err(e) if e.code == ErrorCode::Network => return Err(e),
        Err(e) => {
            log::info!("GitHub email addresses not available ({}); using the public one", e.detail);
            None
        }
    }
    .or_else(|| u.email.clone().map(|e| e.trim().to_string()).filter(|e| e.contains('@')))
    .unwrap_or_default();
    let name = u.name.clone().map(|n| n.trim().to_string()).filter(|n| !n.is_empty()).unwrap_or_else(|| u.login.clone());
    Ok(GitHubIdentity {
        id: u.id.to_string(),
        login: u.login.trim().to_string(),
        name: name.chars().take(200).collect(),
        email,
        avatar: u.avatar_url.filter(|a| a.starts_with("https://")).unwrap_or_default(),
    })
}

/// Revoke the token at sign-out (best effort). GitHub authenticates this call with the app's
/// client id and secret (HTTP Basic) and takes the token in a JSON body; 204 means done.
pub async fn revoke(http: &reqwest::Client, p: &ProviderConfig, endpoint: &str, token: &str) -> bool {
    let Some(secret) = p.client_secret.as_deref() else { return false };
    let r = http
        .delete(endpoint)
        .basic_auth(&p.client_id, Some(secret))
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", API_VERSION)
        .json(&serde_json::json!({ "access_token": token }))
        .timeout(Duration::from_secs(10))
        .send()
        .await;
    match r {
        // 404: GitHub no longer knows the token (already revoked by the person on github.com)
        Ok(r) if r.status().is_success() || r.status().as_u16() == 404 => true,
        Ok(r) => {
            log::info!("sign-out: GitHub did not confirm revocation (HTTP {})", r.status().as_u16());
            false
        }
        Err(e) => {
            log::info!("sign-out: could not reach GitHub to revoke ({})", crate::health::short_error(&e.without_url()));
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn e(email: &str, primary: bool, verified: bool) -> Email {
        Email { email: email.into(), primary, verified }
    }

    #[test]
    fn only_verified_addresses_count() {
        assert_eq!(pick_email(&[e("a@x.io", false, true), e("p@x.io", true, true)]).as_deref(), Some("p@x.io"));
        assert_eq!(pick_email(&[e("p@x.io", true, false), e("v@x.io", false, true)]).as_deref(), Some("v@x.io"));
        assert_eq!(pick_email(&[e("p@x.io", true, false)]), None);
        assert_eq!(pick_email(&[]), None);
    }
}
