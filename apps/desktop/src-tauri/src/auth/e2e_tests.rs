//! End-to-end sign-in against a local mock OpenID provider (no real browser, no real provider):
//! discovery → authorize (the "browser" is a reqwest client that follows the provider's redirect to
//! Lumi's loopback callback) → code exchange with PKCE → ID token validated against the JWKS;
//! then calendar consent, refresh with rotation, retries, sign-out with revocation.

use super::error::ErrorCode;
use super::jwt::testkeys::Signer;
use super::jwt::Jwks;
use super::manager::AuthManager;
use super::pkce;
use super::provider::{IssuerRule, ProviderConfig, ProviderId, TokenBody};
use super::store::{AccountsStore, CalendarAccess, MemoryStore, SecretStore};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

// ------------------------------------------------------------------ mock provider
struct Grant {
    challenge: String,
    nonce: String,
    redirect_uri: String,
    scope: String,
}

#[derive(Default)]
struct Mock {
    base: String,
    signers: Vec<Signer>,
    /// how many keys the JWKS shows (key rotation test: the newest is hidden at first)
    published: usize,
    jwks_fetches: usize,
    grants: HashMap<String, Grant>,
    next: u32,
    sub: String,
    /// valid refresh tokens
    refresh_tokens: Vec<String>,
    rotate: bool,
    refresh_calls: usize,
    /// answer the next N refreshes with 503
    fail_refresh: usize,
    token_requests: Vec<(String, Value)>,
    revoked: Vec<String>,
    deny: bool,
    bad_nonce: bool,
    with_revoke: bool,
    client_id: String,
    access_seq: u32,
}

type Shared = Arc<Mutex<Mock>>;

fn parse_body(content_type: &str, body: &[u8]) -> Value {
    if content_type.contains("json") {
        serde_json::from_slice(body).unwrap_or(Value::Null)
    } else {
        let m: serde_json::Map<String, Value> =
            url::form_urlencoded::parse(body).map(|(k, v)| (k.into_owned(), Value::String(v.into_owned()))).collect();
        Value::Object(m)
    }
}

fn respond(status: u16, ctype: &str, body: &str, extra: &str) -> String {
    format!("HTTP/1.1 {status} X\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\n{extra}Connection: close\r\n\r\n{body}", body.len())
}

fn id_token(m: &Mock, nonce: Option<&str>) -> String {
    let s = m.signers.last().unwrap();
    let now = super::manager::now_s();
    let mut c = json!({"iss": m.base, "sub": m.sub, "aud": m.client_id, "exp": now + 3600, "iat": now, "email": "priya@example.com",
                       "name": "Priya Shah", "picture": "https://pics.example/p.png"});
    if let Some(n) = nonce {
        c["nonce"] = json!(if m.bad_nonce { "not-the-nonce" } else { n });
    }
    s.sign(&c)
}

fn handle(m: &mut Mock, method: &str, target: &str, ctype: &str, body: &[u8]) -> String {
    let u = url::Url::parse(&format!("http://x{target}")).unwrap();
    match (method, u.path()) {
        ("GET", "/.well-known/openid-configuration") => {
            let mut d = json!({"issuer": m.base, "authorization_endpoint": format!("{}/authorize", m.base),
                               "token_endpoint": format!("{}/token", m.base), "jwks_uri": format!("{}/jwks", m.base)});
            if m.with_revoke {
                d["revocation_endpoint"] = json!(format!("{}/revoke", m.base));
            }
            respond(200, "application/json", &d.to_string(), "")
        }
        ("GET", "/jwks") => {
            m.jwks_fetches += 1;
            let keys = Jwks { keys: m.signers.iter().take(m.published).map(|s| s.jwk()).collect() };
            respond(200, "application/json", &serde_json::to_string(&keys).unwrap(), "")
        }
        ("GET", "/authorize") => {
            let q: HashMap<String, String> = u.query_pairs().into_owned().collect();
            assert_eq!(q["response_type"], "code");
            assert_eq!(q["code_challenge_method"], "S256");
            assert_eq!(q["client_id"], m.client_id);
            let redirect = q["redirect_uri"].clone();
            let state = q["state"].clone();
            if m.deny {
                return respond(302, "text/plain", "", &format!("Location: {redirect}?error=access_denied&state={state}\r\n"));
            }
            m.next += 1;
            let code = format!("code-{}", m.next);
            m.grants.insert(code.clone(), Grant { challenge: q["code_challenge"].clone(), nonce: q["nonce"].clone(), redirect_uri: redirect.clone(), scope: q["scope"].clone() });
            respond(302, "text/plain", "", &format!("Location: {redirect}?code={code}&state={state}\r\n"))
        }
        ("POST", "/token") => {
            let p = parse_body(ctype, body);
            m.token_requests.push((ctype.to_string(), p.clone()));
            let get = |k: &str| p.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
            assert_eq!(get("client_id"), m.client_id);
            let err = |e: &str| respond(400, "application/json", &json!({"error": e}).to_string(), "");
            m.access_seq += 1;
            let access = format!("access-{}", m.access_seq);
            match get("grant_type").as_str() {
                "authorization_code" => {
                    let Some(g) = m.grants.remove(&get("code")) else { return err("invalid_grant") };
                    if pkce::challenge(&get("code_verifier")) != g.challenge || get("redirect_uri") != g.redirect_uri {
                        return err("invalid_grant");
                    }
                    let rt = format!("rt-{}", m.next);
                    m.refresh_tokens.push(rt.clone());
                    let body = json!({"access_token": access, "token_type": "Bearer", "expires_in": 3600, "refresh_token": rt,
                                      "id_token": id_token(m, Some(&g.nonce)), "scope": g.scope});
                    respond(200, "application/json", &body.to_string(), "")
                }
                "refresh_token" => {
                    m.refresh_calls += 1;
                    if m.fail_refresh > 0 {
                        m.fail_refresh -= 1;
                        return respond(503, "text/plain", "busy", "");
                    }
                    let rt = get("refresh_token");
                    if !m.refresh_tokens.contains(&rt) {
                        return err("invalid_grant");
                    }
                    let mut body = json!({"access_token": access, "token_type": "Bearer", "expires_in": 3600});
                    if m.rotate {
                        m.refresh_tokens.retain(|x| x != &rt);
                        let new = format!("{rt}+");
                        m.refresh_tokens.push(new.clone());
                        body["refresh_token"] = json!(new);
                    }
                    respond(200, "application/json", &body.to_string(), "")
                }
                _ => err("unsupported_grant_type"),
            }
        }
        ("POST", "/revoke") => {
            let p = parse_body(ctype, body);
            let t = p.get("token").and_then(|v| v.as_str()).unwrap_or("").to_string();
            m.refresh_tokens.retain(|x| x != &t);
            m.revoked.push(t);
            respond(200, "application/json", "{}", "")
        }
        _ => respond(404, "text/plain", "", ""),
    }
}

async fn serve(m: Shared) -> String {
    let l = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
    m.lock().unwrap().base = base.clone();
    tokio::spawn(async move {
        loop {
            let Ok((mut s, _)) = l.accept().await else { break };
            let m = m.clone();
            tokio::spawn(async move {
                let mut buf = vec![];
                let mut chunk = [0u8; 4096];
                let (head_end, content_len) = loop {
                    let n = s.read(&mut chunk).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&buf[..pos]).to_lowercase();
                        let len = head.lines().find_map(|l| l.strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                        break (pos + 4, len);
                    }
                };
                while buf.len() < head_end + content_len {
                    let n = s.read(&mut chunk).await.unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                }
                let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
                let mut first = head.lines().next().unwrap_or("").split_whitespace();
                let (method, target) = (first.next().unwrap_or("").to_string(), first.next().unwrap_or("").to_string());
                let ctype = head.lines().find_map(|l| {
                    let (k, v) = l.split_once(':')?;
                    k.eq_ignore_ascii_case("content-type").then(|| v.trim().to_string())
                }).unwrap_or_default();
                let body = buf[head_end..].to_vec();
                let resp = handle(&mut m.lock().unwrap(), &method, &target, &ctype, &body);
                let _ = s.write_all(resp.as_bytes()).await;
                let _ = s.shutdown().await;
            });
        }
    });
    base
}

// ------------------------------------------------------------------ fixtures
fn test_http() -> reqwest::Client {
    reqwest::Client::builder().no_proxy().timeout(Duration::from_secs(10)).build().unwrap()
}

fn config(id: ProviderId, base: &str, body: TokenBody, host: &str) -> ProviderConfig {
    let mut p = ProviderConfig::production(id, "lumi-test-client".into(), None);
    p.discovery_url = format!("{base}/.well-known/openid-configuration");
    p.discovery_issuer = base.to_string();
    p.issuer_rule = IssuerRule::Exact(vec![base.to_string()]);
    p.authorize_endpoint = None;
    p.token_endpoint = None;
    p.revoke_fallback = None;
    p.token_body = body;
    p.redirect_host = host.into();
    p.allow_http_loopback = true;
    p
}

struct Env {
    mock: Shared,
    mgr: Arc<AuthManager>,
    secrets: Arc<MemoryStore>,
    _dir: tempfile::TempDir,
}

async fn env(id: ProviderId, body: TokenBody, host: &str, signer: Signer, tweak: impl FnOnce(&mut Mock)) -> Env {
    let mut m = Mock { signers: vec![signer], published: 1, sub: "user-42".into(), client_id: "lumi-test-client".into(), with_revoke: true, ..Default::default() };
    tweak(&mut m);
    let mock = Arc::new(Mutex::new(m));
    let base = serve(mock.clone()).await;
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(MemoryStore::default());
    let mut mgr = AuthManager::new(vec![config(id, &base, body, host)], true, AccountsStore::open(dir.path().join("accounts.json")), secrets.clone(), test_http());
    mgr.retry_delays = vec![Duration::from_millis(5), Duration::from_millis(5)];
    Env { mock, mgr: Arc::new(mgr), secrets, _dir: dir }
}

/// The "browser": follows the provider's redirect to Lumi's loopback callback.
fn browser() -> impl Fn(&str) -> Result<(), String> + Send + Sync {
    |url: &str| {
        let url = url.to_string();
        tokio::spawn(async move {
            let r = test_http().get(&url).send().await.expect("callback reachable");
            assert!(r.status().is_success() || r.status().as_u16() == 200, "callback page: {}", r.status());
        });
        Ok(())
    }
}

// ------------------------------------------------------------------ tests
#[tokio::test]
async fn google_style_sign_in_form_body_es256() {
    let e = env(ProviderId::Google, TokenBody::Form, "127.0.0.1", Signer::es256("g1"), |_| {}).await;
    let a = e.mgr.sign_in(ProviderId::Google, &browser()).await.expect("signed in");
    assert_eq!(a.id, "google:user-42");
    assert_eq!(a.email, "priya@example.com");
    assert_eq!(a.name, "Priya Shah");
    assert_eq!(a.picture, "https://pics.example/p.png");
    assert_eq!(a.calendar, CalendarAccess::NotAsked);
    // the refresh token is in the keychain, not in accounts.json
    assert_eq!(e.secrets.get("google:user-42").unwrap().as_deref(), Some("rt-1"));
    let file = std::fs::read_to_string(e.mgr.accounts.path()).unwrap();
    assert!(!file.contains("rt-1") && !file.contains("access-"));
    assert_eq!(e.mgr.accounts.get().active.as_deref(), Some("google:user-42"));
    let m = e.mock.lock().unwrap();
    let (ctype, body) = &m.token_requests[0];
    assert!(ctype.starts_with("application/x-www-form-urlencoded"), "{ctype}");
    assert_eq!(body["grant_type"], "authorization_code");
    assert!(body.get("state").is_none(), "form-body providers get the standard parameters only");
    assert_eq!(m.jwks_fetches, 1);
}

#[tokio::test]
async fn claude_style_sign_in_json_body_rs256() {
    let e = env(ProviderId::Claude, TokenBody::Json, "127.0.0.1", Signer::rs256("c1"), |_| {}).await;
    let a = e.mgr.sign_in(ProviderId::Claude, &browser()).await.expect("signed in");
    assert_eq!(a.provider, ProviderId::Claude);
    assert_eq!(a.calendar, CalendarAccess::None, "Claude has no calendar");
    {
        let m = e.mock.lock().unwrap();
        let (ctype, body) = &m.token_requests[0];
        assert!(ctype.starts_with("application/json"), "{ctype}");
        assert!(body["state"].is_string());
        assert_eq!(body["code_verifier"].as_str().unwrap().len(), 43);
    }
    // no calendar step for Claude
    let err = e.mgr.calendar_consent(&a.id, &browser()).await.unwrap_err();
    assert_eq!(err.code, ErrorCode::Unavailable);
}

#[tokio::test]
async fn microsoft_style_localhost_calendar_consent_and_rotation() {
    let e = env(ProviderId::Microsoft, TokenBody::Form, "localhost", Signer::rs256("m1"), |m| {
        m.rotate = true;
        m.with_revoke = false;
    })
    .await;
    let a = e.mgr.sign_in(ProviderId::Microsoft, &browser()).await.expect("signed in");
    let a = e.mgr.calendar_consent(&a.id, &browser()).await.expect("calendar");
    assert_eq!(a.calendar, CalendarAccess::Granted);
    assert_eq!(e.secrets.get(&a.id).unwrap().as_deref(), Some("rt-2"), "the consent's refresh token replaces the first");
    // the cached token from the consent is used without a refresh
    let t1 = e.mgr.calendar_token(&a.id).await.unwrap();
    assert_eq!(e.mock.lock().unwrap().refresh_calls, 0);
    // once it is near expiry, several callers at once cause one refresh
    e.mgr.expire_cached(&a.id);
    let mut joins = vec![];
    for _ in 0..5 {
        let mgr = e.mgr.clone();
        let id = a.id.clone();
        joins.push(tokio::spawn(async move { mgr.calendar_token(&id).await.unwrap() }));
    }
    let mut got = vec![];
    for j in joins {
        got.push(j.await.unwrap());
    }
    assert!(got.iter().all(|t| t == &got[0]));
    assert_ne!(got[0], t1);
    {
        let m = e.mock.lock().unwrap();
        assert_eq!(m.refresh_calls, 1, "one refresh at a time");
        let (_, body) = m.token_requests.last().unwrap();
        assert_eq!(body["scope"], "offline_access Calendars.Read");
    }
    // rotation: the new refresh token was stored, the old one is spent
    assert_eq!(e.secrets.get(&a.id).unwrap().as_deref(), Some("rt-2+"));
    e.mgr.expire_cached(&a.id);
    e.mgr.calendar_token(&a.id).await.unwrap();
    assert_eq!(e.secrets.get(&a.id).unwrap().as_deref(), Some("rt-2++"));
    // sign-out: Microsoft has no revocation, the token is just forgotten
    e.mgr.sign_out(&a.id).await.unwrap();
    assert!(e.mock.lock().unwrap().revoked.is_empty());
    assert_eq!(e.secrets.get(&a.id).unwrap(), None);
    assert!(e.mgr.accounts.get().accounts.is_empty());
}

#[tokio::test]
async fn refresh_retries_on_server_errors_but_not_on_invalid_grant() {
    let e = env(ProviderId::Google, TokenBody::Form, "127.0.0.1", Signer::es256("g"), |m| m.fail_refresh = 2).await;
    let a = e.mgr.sign_in(ProviderId::Google, &browser()).await.unwrap();
    e.mgr.calendar_consent(&a.id, &browser()).await.unwrap();
    e.mgr.expire_cached(&a.id);
    e.mgr.calendar_token(&a.id).await.expect("third try works");
    assert_eq!(e.mock.lock().unwrap().refresh_calls, 3);
    // the provider no longer knows the refresh token: no retry, "sign in again"
    e.mock.lock().unwrap().refresh_tokens.clear();
    e.mgr.expire_cached(&a.id);
    let err = e.mgr.calendar_token(&a.id).await.unwrap_err();
    assert_eq!(err.code, ErrorCode::Expired);
    assert_eq!(e.mock.lock().unwrap().refresh_calls, 4);
    assert!(e.mgr.accounts.get().get(&a.id).unwrap().needs_sign_in);
    let (acct, cal) = e.mgr.active_with_calendar().await;
    assert!(acct.unwrap().needs_sign_in && cal.is_none());
}

#[tokio::test]
async fn sign_out_revokes_and_forgets() {
    let e = env(ProviderId::Google, TokenBody::Form, "127.0.0.1", Signer::es256("g"), |_| {}).await;
    let a = e.mgr.sign_in(ProviderId::Google, &browser()).await.unwrap();
    e.mgr.sign_out(&a.id).await.unwrap();
    assert_eq!(e.mock.lock().unwrap().revoked, vec!["rt-1".to_string()]);
    assert_eq!(e.secrets.get(&a.id).unwrap(), None);
    assert_eq!(e.mgr.accounts.get().active, None);
}

#[tokio::test]
async fn two_accounts_switch_and_delete_everything() {
    let e = env(ProviderId::Google, TokenBody::Form, "127.0.0.1", Signer::es256("g"), |_| {}).await;
    let a = e.mgr.sign_in(ProviderId::Google, &browser()).await.unwrap();
    e.mock.lock().unwrap().sub = "user-99".into();
    let b = e.mgr.sign_in(ProviderId::Google, &browser()).await.unwrap();
    assert_ne!(a.id, b.id);
    assert_eq!(e.mgr.accounts.get().active.as_deref(), Some(b.id.as_str()));
    e.mgr.set_active(&a.id).unwrap();
    assert_eq!(e.mgr.view().active.as_deref(), Some(a.id.as_str()));
    assert!(e.mgr.set_active("google:nobody").is_err());
    e.mgr.forget_everything().await.unwrap();
    assert_eq!(e.mock.lock().unwrap().revoked.len(), 2);
    assert!(e.secrets.items.lock().unwrap().is_empty());
    assert!(!e.mgr.accounts.path().exists());
    assert!(e.mgr.view().accounts.is_empty());
}

#[tokio::test]
async fn denied_timeout_cancel_and_bad_nonce() {
    let e = env(ProviderId::Google, TokenBody::Form, "127.0.0.1", Signer::es256("g"), |m| m.deny = true).await;
    assert_eq!(e.mgr.sign_in(ProviderId::Google, &browser()).await.unwrap_err().code, ErrorCode::Denied);

    let mut e = env(ProviderId::Google, TokenBody::Form, "127.0.0.1", Signer::es256("g"), |_| {}).await;
    Arc::get_mut(&mut e.mgr).unwrap().timeout = Duration::from_millis(100);
    let nothing = |_: &str| Ok(());
    assert_eq!(e.mgr.sign_in(ProviderId::Google, &nothing).await.unwrap_err().code, ErrorCode::Timeout);

    let e = env(ProviderId::Google, TokenBody::Form, "127.0.0.1", Signer::es256("g"), |_| {}).await;
    let mgr = e.mgr.clone();
    let waiter = tokio::spawn(async move { mgr.sign_in(ProviderId::Google, &|_: &str| Ok(())).await });
    for _ in 0..100 {
        if e.mgr.view().signing_in {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(e.mgr.cancel());
    assert_eq!(waiter.await.unwrap().unwrap_err().code, ErrorCode::Cancelled);
    assert!(!e.mgr.view().signing_in);

    let e = env(ProviderId::Google, TokenBody::Form, "127.0.0.1", Signer::es256("g"), |m| m.bad_nonce = true).await;
    let err = e.mgr.sign_in(ProviderId::Google, &browser()).await.unwrap_err();
    assert_eq!(err.code, ErrorCode::Invalid);
    assert!(err.detail.contains("nonce"));
    assert!(e.mgr.accounts.get().accounts.is_empty());
    assert!(e.secrets.items.lock().unwrap().is_empty(), "nothing is kept from a rejected sign-in");
}

#[tokio::test]
async fn rotated_signing_key_fetches_the_jwks_again() {
    let e = env(ProviderId::Google, TokenBody::Form, "127.0.0.1", Signer::es256("old"), |_| {}).await;
    e.mgr.sign_in(ProviderId::Google, &browser()).await.unwrap();
    {
        let mut m = e.mock.lock().unwrap();
        m.signers.push(Signer::rs256("new"));
        m.published = 2;
        m.sub = "user-7".into();
    }
    // the cached JWKS does not have "new" and was fetched < 1 minute ago: the rate limit keeps it
    let err = e.mgr.sign_in(ProviderId::Google, &browser()).await.unwrap_err();
    assert!(err.detail.contains("unknown key"), "{}", err.detail);
    assert_eq!(e.mock.lock().unwrap().jwks_fetches, 1);

    // without the rate limit (as after a minute), an unknown kid fetches the JWKS once more
    let mut e = env(ProviderId::Google, TokenBody::Form, "127.0.0.1", Signer::es256("old"), |_| {}).await;
    Arc::get_mut(&mut e.mgr).unwrap().set_jwks_min_refetch(Duration::ZERO);
    e.mgr.sign_in(ProviderId::Google, &browser()).await.unwrap();
    {
        let mut m = e.mock.lock().unwrap();
        m.signers.push(Signer::rs256("new"));
        m.published = 2;
    }
    e.mgr.sign_in(ProviderId::Google, &browser()).await.expect("new key found");
    assert_eq!(e.mock.lock().unwrap().jwks_fetches, 2);
}

#[tokio::test]
async fn keychain_missing_falls_back_to_memory_with_a_warning() {
    let e = env(ProviderId::Google, TokenBody::Form, "127.0.0.1", Signer::es256("g"), |_| {}).await;
    e.secrets.broken.store(true, std::sync::atomic::Ordering::Relaxed);
    let a = e.mgr.sign_in(ProviderId::Google, &browser()).await.expect("sign-in still works");
    let v = e.mgr.view();
    assert!(v.keychain_warning.unwrap().contains("keychain"));
    assert_eq!(e.mgr.secrets_for_test(&a.id).as_deref(), Some("rt-1"));
}

#[tokio::test]
async fn unconfigured_provider_and_skip_rules() {
    let e = env(ProviderId::Google, TokenBody::Form, "127.0.0.1", Signer::es256("g"), |_| {}).await;
    assert_eq!(e.mgr.sign_in(ProviderId::Claude, &browser()).await.unwrap_err().code, ErrorCode::Unavailable);
    // dev build: may continue without an account
    e.mgr.continue_without_account().unwrap();
    assert!(e.mgr.view().without_account);
    let dir = tempfile::tempdir().unwrap();
    let release = AuthManager::new(
        vec![ProviderConfig::production(ProviderId::Google, "x".into(), None)],
        false,
        AccountsStore::open(dir.path().join("a.json")),
        Arc::new(MemoryStore::default()),
        test_http(),
    );
    assert!(!release.can_skip());
    assert_eq!(release.continue_without_account().unwrap_err().code, ErrorCode::Unavailable);
    let empty = AuthManager::new(vec![], false, AccountsStore::open(dir.path().join("b.json")), Arc::new(MemoryStore::default()), test_http());
    assert!(empty.can_skip(), "a build with no provider must not lock people out");
}
