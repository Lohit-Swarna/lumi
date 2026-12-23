//! Small client for the backend REST API (`/api/...`), with the optional API token.

use crate::settings::Settings;
use serde_json::Value;
use std::time::Duration;

#[derive(Clone)]
pub struct Api {
    http: reqwest::Client,
    pub base: String,
    token: Option<String>,
}

pub fn short_error(e: &reqwest::Error) -> String {
    crate::health::short_error(e)
}

impl Api {
    pub fn new(http: reqwest::Client, settings: &Settings) -> Self {
        Self { http, base: settings.backend_url(), token: settings.token() }
    }

    fn url(&self, path: &str) -> String {
        format!("{}{}", self.base, path)
    }

    fn req(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        let mut r = self.http.request(method, self.url(path));
        if let Some(t) = &self.token {
            r = r.bearer_auth(t);
        }
        r
    }

    async fn send(&self, rb: reqwest::RequestBuilder) -> Result<Value, String> {
        let r = rb.send().await.map_err(|e| short_error(&e))?;
        let code = r.status().as_u16();
        let text = r.text().await.map_err(|e| e.to_string())?;
        if !(200..300).contains(&code) {
            let detail = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|v| v.get("detail").map(|d| d.as_str().map(String::from).unwrap_or_else(|| d.to_string())));
            return Err(match detail {
                Some(d) => format!("HTTP {code}: {d}"),
                None => format!("HTTP {code}"),
            });
        }
        if text.trim().is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(&text).map_err(|e| format!("invalid JSON from the backend: {e}"))
    }

    pub async fn get(&self, path: &str) -> Result<Value, String> {
        self.send(self.req(reqwest::Method::GET, path)).await
    }

    pub async fn post(&self, path: &str, body: &Value) -> Result<Value, String> {
        self.send(self.req(reqwest::Method::POST, path).json(body)).await
    }

    pub async fn post_with_timeout(&self, path: &str, body: &Value, timeout: Duration) -> Result<Value, String> {
        self.send(self.req(reqwest::Method::POST, path).json(body).timeout(timeout)).await
    }

    pub async fn put(&self, path: &str, body: &Value) -> Result<Value, String> {
        self.send(self.req(reqwest::Method::PUT, path).json(body)).await
    }

    pub async fn delete(&self, path: &str) -> Result<Value, String> {
        self.send(self.req(reqwest::Method::DELETE, path)).await
    }

    /// `ws://` URL for a path (stream URLs from the backend are paths like
    /// `/api/extension/sessions/<id>/stream`), with `?token=` when needed.
    pub fn ws_url(&self, path_or_url: &str) -> String {
        ws_url(&self.base, path_or_url, self.token.as_deref())
    }
}

/// Build a WebSocket URL from the backend base URL and a path (or a full ws/http URL).
pub fn ws_url(base: &str, path_or_url: &str, token: Option<&str>) -> String {
    let mut s = if path_or_url.starts_with("ws://") || path_or_url.starts_with("wss://") {
        path_or_url.to_string()
    } else if let Some(rest) = path_or_url.strip_prefix("http://") {
        format!("ws://{rest}")
    } else if let Some(rest) = path_or_url.strip_prefix("https://") {
        format!("wss://{rest}")
    } else {
        let b = base.trim_end_matches('/');
        let b = b.strip_prefix("https://").map(|r| format!("wss://{r}")).unwrap_or_else(|| {
            b.strip_prefix("http://").map(|r| format!("ws://{r}")).unwrap_or_else(|| b.to_string())
        });
        format!("{b}/{}", path_or_url.trim_start_matches('/'))
    };
    if let Some(t) = token {
        if !s.contains("token=") {
            s.push(if s.contains('?') { '&' } else { '?' });
            s.push_str("token=");
            s.push_str(&url::form_urlencoded::byte_serialize(t.as_bytes()).collect::<String>());
        }
    }
    s
}

/// Only API paths may be requested from the UI.
pub fn check_ui_path(path: &str) -> Result<(), String> {
    if !path.starts_with("/api/") || path.contains("..") || path.contains("://") || path.contains('\\') {
        return Err("invalid API path".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ws_urls() {
        assert_eq!(ws_url("http://127.0.0.1:8000", "/api/ws?meeting=*", None), "ws://127.0.0.1:8000/api/ws?meeting=*");
        assert_eq!(
            ws_url("http://127.0.0.1:8000/", "/api/extension/sessions/m1/stream", Some("a b")),
            "ws://127.0.0.1:8000/api/extension/sessions/m1/stream?token=a+b"
        );
        assert_eq!(ws_url("https://lumi.example", "/api/ws?meeting=*", Some("t")), "wss://lumi.example/api/ws?meeting=*&token=t");
        assert_eq!(ws_url("http://x", "ws://y/s?token=1", Some("2")), "ws://y/s?token=1");
        assert_eq!(ws_url("http://x", "http://y/s", None), "ws://y/s");
    }

    #[test]
    fn ui_paths() {
        assert!(check_ui_path("/api/settings").is_ok());
        assert!(check_ui_path("/api/meetings/abc/ask").is_ok());
        assert!(check_ui_path("http://evil/api/x").is_err());
        assert!(check_ui_path("/api/../x").is_err());
        assert!(check_ui_path("/other").is_err());
    }
}
