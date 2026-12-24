//! The loopback redirect (RFC 8252 §7.3): a one-shot HTTP listener on a random port that receives
//! `GET /callback?code=…&state=…` from the browser and answers with a friendly page.

use super::error::{AuthError, AuthResult, ErrorCode};
use super::pkce::same;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

/// How long Lumi waits for the browser.
pub const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const MAX_REQUEST: usize = 16 * 1024;

pub struct Loopback {
    listeners: Vec<TcpListener>,
    pub port: u16,
    pub host: String,
}

/// What the browser brought back.
#[derive(Debug, PartialEq, Eq)]
pub enum Callback {
    Code(String),
    Error { error: String, description: String },
}

impl Loopback {
    /// Listen on 127.0.0.1 with a random port; for `localhost` (Microsoft) also on [::1] with the
    /// same port when possible, because browsers may resolve `localhost` to either.
    pub async fn bind(host: &str) -> AuthResult<Self> {
        let v4 = TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| AuthError::invalid(format!("cannot listen for the browser: {e}")))?;
        let port = v4.local_addr().map_err(|e| AuthError::invalid(e.to_string()))?.port();
        let mut listeners = vec![v4];
        if host == "localhost" {
            if let Ok(v6) = TcpListener::bind(("::1", port)).await {
                listeners.push(v6);
            }
        }
        Ok(Self { listeners, port, host: host.to_string() })
    }

    pub fn redirect_uri(&self) -> String {
        format!("http://{}:{}/callback", self.host, self.port)
    }

    /// Wait for the callback with the expected `state`, until `timeout` or `cancel`.
    pub async fn wait(self, expected_state: &str, timeout: Duration, cancel: oneshot::Receiver<()>) -> AuthResult<Callback> {
        let Loopback { listeners, .. } = self;
        let (tx, mut rx) = tokio::sync::mpsc::channel::<TcpStream>(8);
        let mut accept_tasks = vec![];
        for l in listeners {
            let tx = tx.clone();
            accept_tasks.push(tokio::spawn(async move {
                while let Ok((s, _)) = l.accept().await {
                    if tx.send(s).await.is_err() {
                        break;
                    }
                }
            }));
        }
        drop(tx);
        let deadline = tokio::time::sleep(timeout);
        tokio::pin!(deadline);
        tokio::pin!(cancel);
        let result = loop {
            tokio::select! {
                _ = &mut deadline => break Err(AuthError::new(ErrorCode::Timeout, "no answer from the browser")),
                _ = &mut cancel => break Err(AuthError::new(ErrorCode::Cancelled, "sign-in cancelled")),
                stream = rx.recv() => {
                    let Some(stream) = stream else { break Err(AuthError::invalid("listener closed")) };
                    match handle(stream, expected_state).await {
                        Some(cb) => break Ok(cb),
                        None => continue,
                    }
                }
            }
        };
        for t in accept_tasks {
            t.abort();
        }
        result
    }
}

/// Parse a request target like `/callback?code=x&state=y`. `None` for anything that is not the
/// callback path.
pub fn parse_target(target: &str) -> Option<Vec<(String, String)>> {
    let u = url::Url::parse(&format!("http://127.0.0.1{target}")).ok()?;
    if u.path() != "/callback" {
        return None;
    }
    Some(u.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect())
}

/// Decide what a callback means. `None`: not for us (wrong or missing state) - keep waiting.
pub fn interpret(params: &[(String, String)], expected_state: &str) -> Option<Callback> {
    let get = |k: &str| params.iter().find(|(a, _)| a == k).map(|(_, v)| v.clone());
    let state = get("state")?;
    if !same(&state, expected_state) {
        return None;
    }
    if let Some(error) = get("error") {
        return Some(Callback::Error { error, description: get("error_description").unwrap_or_default() });
    }
    get("code").filter(|c| !c.is_empty()).map(Callback::Code)
}

async fn handle(mut stream: TcpStream, expected_state: &str) -> Option<Callback> {
    let mut buf = Vec::with_capacity(2048);
    let mut chunk = [0u8; 2048];
    let read = tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let n = stream.read(&mut chunk).await.ok()?;
            if n == 0 {
                return Some(());
            }
            buf.extend_from_slice(&chunk[..n]);
            if buf.windows(4).any(|w| w == b"\r\n\r\n") || buf.len() > MAX_REQUEST {
                return Some(());
            }
        }
    })
    .await;
    read.ok().flatten()?;
    let text = String::from_utf8_lossy(&buf);
    let line = text.lines().next().unwrap_or("");
    let mut parts = line.split_whitespace();
    let (method, target) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let outcome = if method == "GET" { parse_target(target).map(|p| interpret(&p, expected_state)) } else { None };
    let (status, page) = match &outcome {
        None => ("404 Not Found", String::new()),
        Some(None) => ("400 Bad Request", page(false, "This sign-in link is out of date. Go back to Lumi and try again.")),
        Some(Some(Callback::Code(_))) => ("200 OK", page(true, "You're signed in. You can close this tab and go back to Lumi.")),
        Some(Some(Callback::Error { error, .. })) if error == "access_denied" => {
            ("200 OK", page(false, "You didn't give Lumi permission. You can close this tab and go back to Lumi."))
        }
        Some(Some(Callback::Error { .. })) => ("200 OK", page(false, "Sign-in didn't finish. Go back to Lumi to try again.")),
    };
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nConnection: close\r\n\r\n{page}",
        page.len()
    );
    let _ = stream.write_all(resp.as_bytes()).await;
    let _ = stream.shutdown().await;
    outcome.flatten()
}

/// The small page the browser shows after the redirect (no scripts, no external resources).
pub fn page(ok: bool, message: &str) -> String {
    let title = if ok { "Signed in to Lumi" } else { "Lumi" };
    let mark = if ok { "&#10003;" } else { "!" };
    format!(
        r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{title}</title>
<style>html,body{{height:100%;margin:0}}body{{display:flex;align-items:center;justify-content:center;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:#f7f6fb;color:#1d1b26}}
.card{{max-width:420px;padding:40px 36px;text-align:center;background:#fff;border-radius:20px;box-shadow:0 10px 40px rgba(60,40,120,.12)}}
.orb{{width:64px;height:64px;margin:0 auto 18px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#c9b8ff,#7c5cff 60%,#5a3fd6);display:flex;align-items:center;justify-content:center;color:#fff;font-size:28px;font-weight:700}}
h1{{font-size:22px;margin:0 0 8px}}p{{margin:0;color:#5b5870}}
@media (prefers-color-scheme:dark){{body{{background:#14121c;color:#f2f0fa}}.card{{background:#1f1c2b;box-shadow:none}}p{{color:#b4b0c8}}}}</style></head>
<body><div class="card"><div class="orb">{mark}</div><h1>{title}</h1><p>{message}</p></div></body></html>"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn targets() {
        assert_eq!(parse_target("/favicon.ico"), None);
        let p = parse_target("/callback?code=a%2Bb&state=s1").unwrap();
        assert_eq!(p, vec![("code".to_string(), "a+b".to_string()), ("state".to_string(), "s1".to_string())]);
        assert!(parse_target("/callback").unwrap().is_empty());
    }

    #[test]
    fn state_must_match() {
        let p = |s: &str| parse_target(s).unwrap();
        assert_eq!(interpret(&p("/callback?code=c&state=good"), "good"), Some(Callback::Code("c".into())));
        assert_eq!(interpret(&p("/callback?code=c&state=bad"), "good"), None);
        assert_eq!(interpret(&p("/callback?code=c"), "good"), None);
        assert_eq!(
            interpret(&p("/callback?error=access_denied&error_description=no&state=good"), "good"),
            Some(Callback::Error { error: "access_denied".into(), description: "no".into() })
        );
        // an error without the right state could come from anywhere: ignored
        assert_eq!(interpret(&p("/callback?error=access_denied"), "good"), None);
        assert_eq!(interpret(&p("/callback?state=good"), "good"), None);
    }

    async fn get(port: u16, target: &str) -> (u16, String) {
        let mut s = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        s.write_all(format!("GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").as_bytes()).await.unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).await.unwrap();
        let code = out.split_whitespace().nth(1).unwrap().parse().unwrap();
        (code, out)
    }

    #[tokio::test]
    async fn listener_ignores_strays_and_returns_the_code() {
        let lb = Loopback::bind("127.0.0.1").await.unwrap();
        let port = lb.port;
        assert_eq!(lb.redirect_uri(), format!("http://127.0.0.1:{port}/callback"));
        let (_tx, rx) = oneshot::channel();
        let waiter = tokio::spawn(lb.wait("st", Duration::from_secs(10), rx));
        let (code, _) = get(port, "/favicon.ico").await;
        assert_eq!(code, 404);
        let (code, body) = get(port, "/callback?code=x&state=forged").await;
        assert_eq!(code, 400);
        assert!(body.contains("out of date"));
        let (code, body) = get(port, "/callback?code=the-code&state=st").await;
        assert_eq!(code, 200);
        assert!(body.contains("You're signed in"));
        assert!(!body.contains("the-code"), "the page never repeats the code");
        assert_eq!(waiter.await.unwrap().unwrap(), Callback::Code("the-code".into()));
    }

    #[tokio::test]
    async fn timeout_and_cancel() {
        let lb = Loopback::bind("127.0.0.1").await.unwrap();
        let (_tx, rx) = oneshot::channel();
        let e = lb.wait("s", Duration::from_millis(50), rx).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Timeout);
        let lb = Loopback::bind("localhost").await.unwrap();
        assert!(lb.redirect_uri().starts_with("http://localhost:"));
        let (tx, rx) = oneshot::channel();
        let w = tokio::spawn(lb.wait("s", Duration::from_secs(30), rx));
        tx.send(()).unwrap();
        assert_eq!(w.await.unwrap().unwrap_err().code, ErrorCode::Cancelled);
    }

    #[test]
    fn pages_have_no_scripts() {
        let p = page(true, "ok");
        assert!(!p.contains("<script"));
        assert!(p.contains("Signed in to Lumi"));
    }
}
