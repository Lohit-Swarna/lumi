//! Health checks of the backend (`GET /api/health`) and Ollama (`GET /api/tags`).

use serde::{Deserialize, Serialize};
use std::time::Duration;

pub const CHECK_INTERVAL: Duration = Duration::from_secs(10);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(4);

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct BackendHealth {
    /// The backend answered `/api/health` with a JSON document.
    pub up: bool,
    /// The backend's own `ok` flag (true when its LLM is usable).
    pub ok: bool,
    pub version: Option<String>,
    pub llm_backend: Option<String>,
    pub llm_model: Option<String>,
    pub llm_error: Option<String>,
    pub search_ok: Option<bool>,
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct ModelInfo {
    pub name: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub modified_at: String,
    #[serde(default)]
    pub parameter_size: Option<String>,
    #[serde(default)]
    pub quantization_level: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct OllamaStatus {
    pub up: bool,
    pub models: Vec<ModelInfo>,
    /// Sum of the model sizes reported by Ollama (bytes on disk; shared layers are counted once
    /// per model, so this can slightly overstate the real disk use).
    pub total_size: u64,
    pub error: Option<String>,
}

pub fn parse_backend_health(status: u16, body: &str) -> BackendHealth {
    let mut h = BackendHealth::default();
    let json: serde_json::Value = match serde_json::from_str(body) {
        Ok(v) => v,
        Err(_) => {
            h.error = Some(format!("unexpected response (HTTP {status})"));
            return h;
        }
    };
    if !(200..300).contains(&status) {
        h.error = Some(
            json.get("detail")
                .and_then(|d| d.as_str())
                .map(|d| format!("HTTP {status}: {d}"))
                .unwrap_or_else(|| format!("HTTP {status}")),
        );
        // 401/403 means the server is there but protected: still "up".
        h.up = status == 401 || status == 403;
        return h;
    }
    h.up = true;
    h.ok = json.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
    h.version = json.get("version").and_then(|v| v.as_str()).map(String::from);
    if let Some(llm) = json.get("llm") {
        h.llm_backend = llm.get("backend").and_then(|v| v.as_str()).map(String::from);
        h.llm_model = llm.get("model").and_then(|v| v.as_str()).map(String::from);
        h.llm_error = llm.get("error").and_then(|v| v.as_str()).map(String::from);
    }
    h.search_ok = json.get("search").and_then(|s| s.get("ok")).and_then(|v| v.as_bool());
    h
}

pub fn parse_ollama_tags(status: u16, body: &str) -> OllamaStatus {
    #[derive(Deserialize)]
    struct Details {
        parameter_size: Option<String>,
        quantization_level: Option<String>,
    }
    #[derive(Deserialize)]
    struct RawModel {
        #[serde(default)]
        name: String,
        #[serde(default)]
        model: String,
        #[serde(default)]
        size: u64,
        #[serde(default)]
        modified_at: String,
        details: Option<Details>,
    }
    #[derive(Deserialize)]
    struct Tags {
        #[serde(default)]
        models: Vec<RawModel>,
    }
    if !(200..300).contains(&status) {
        return OllamaStatus { error: Some(format!("HTTP {status}")), ..Default::default() };
    }
    match serde_json::from_str::<Tags>(body) {
        Ok(tags) => {
            let models: Vec<ModelInfo> = tags
                .models
                .into_iter()
                .map(|m| ModelInfo {
                    name: if m.name.is_empty() { m.model } else { m.name },
                    size: m.size,
                    modified_at: m.modified_at,
                    parameter_size: m.details.as_ref().and_then(|d| d.parameter_size.clone()),
                    quantization_level: m.details.as_ref().and_then(|d| d.quantization_level.clone()),
                })
                .collect();
            let total_size = models.iter().map(|m| m.size).sum();
            OllamaStatus { up: true, models, total_size, error: None }
        }
        Err(e) => OllamaStatus { error: Some(format!("unexpected response: {e}")), ..Default::default() },
    }
}

/// True when `wanted` (e.g. `qwen3:4b`, `nomic-embed-text`) is among the pulled models.
pub fn has_model(models: &[ModelInfo], wanted: &str) -> bool {
    let wanted_full = if wanted.contains(':') { wanted.to_string() } else { format!("{wanted}:latest") };
    models.iter().any(|m| m.name == wanted || m.name == wanted_full)
}

pub fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .no_proxy() // local services; never route through a system proxy
        .build()
        .expect("http client")
}

pub async fn check_backend(client: &reqwest::Client, base: &str) -> BackendHealth {
    check_backend_with(client, base, None).await
}

/// With the engine's token (v4: the engine this app runs, and team servers, require one).
pub async fn check_backend_with(client: &reqwest::Client, base: &str, token: Option<&str>) -> BackendHealth {
    let mut rb = client.get(format!("{base}/api/health"));
    if let Some(t) = token {
        rb = rb.bearer_auth(t);
    }
    match rb.send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            let body = resp.text().await.unwrap_or_default();
            parse_backend_health(status, &body)
        }
        Err(e) => BackendHealth { error: Some(short_error(&e)), ..Default::default() },
    }
}

pub async fn check_ollama(client: &reqwest::Client, base: &str) -> OllamaStatus {
    match client.get(format!("{base}/api/tags")).send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            let body = resp.text().await.unwrap_or_default();
            parse_ollama_tags(status, &body)
        }
        Err(e) => OllamaStatus { error: Some(short_error(&e)), ..Default::default() },
    }
}

pub fn short_error(e: &reqwest::Error) -> String {
    if e.is_connect() {
        "not reachable".into()
    } else if e.is_timeout() {
        "timed out".into()
    } else {
        e.to_string()
    }
}

/// One line for the tray menu, e.g. "Backend: running  ·  Ollama: stopped".
pub fn status_line(backend_up: bool, backend_starting: bool, ollama_up: bool) -> String {
    let b = if backend_up {
        "running"
    } else if backend_starting {
        "starting"
    } else {
        "stopped"
    };
    let o = if ollama_up { "running" } else { "stopped" };
    format!("Backend: {b}  \u{b7}  Ollama: {o}")
}

pub fn human_bytes(n: u64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let mut v = n as f64;
    let mut i = 0;
    while v >= 1000.0 && i < UNITS.len() - 1 {
        v /= 1000.0;
        i += 1;
    }
    if i == 0 {
        format!("{n} B")
    } else {
        format!("{v:.1} {}", UNITS[i])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backend_health_ok() {
        let body = r#"{"ok": true, "llm": {"backend": "ollama", "ok": true, "model": "qwen3:4b"},
            "search": {"ok": false, "error": "x"}, "stt": {}, "tts": {}, "bots": {}, "version": "1.0.0"}"#;
        let h = parse_backend_health(200, body);
        assert!(h.up && h.ok);
        assert_eq!(h.version.as_deref(), Some("1.0.0"));
        assert_eq!(h.llm_model.as_deref(), Some("qwen3:4b"));
        assert_eq!(h.search_ok, Some(false));
    }

    #[test]
    fn backend_up_but_llm_missing() {
        let body = r#"{"ok": false, "llm": {"backend": "ollama", "ok": false, "model": "qwen3:4b",
            "error": "model 'qwen3:4b' not pulled"}}"#;
        let h = parse_backend_health(200, body);
        assert!(h.up);
        assert!(!h.ok);
        assert!(h.llm_error.unwrap().contains("not pulled"));
    }

    #[test]
    fn backend_errors() {
        assert!(!parse_backend_health(200, "<html>").up);
        let h = parse_backend_health(401, r#"{"detail": "auth required"}"#);
        assert!(h.up && !h.ok);
        assert!(h.error.unwrap().contains("401"));
        assert!(!parse_backend_health(500, r#"{"detail": "boom"}"#).up);
    }

    #[test]
    fn ollama_tags() {
        let body = r#"{"models": [
            {"name": "qwen3:4b", "model": "qwen3:4b", "size": 2600000000, "modified_at": "2025-05-01T00:00:00Z",
             "details": {"parameter_size": "4.0B", "quantization_level": "Q4_K_M"}},
            {"model": "nomic-embed-text:latest", "size": 274000000}
        ]}"#;
        let s = parse_ollama_tags(200, body);
        assert!(s.up);
        assert_eq!(s.models.len(), 2);
        assert_eq!(s.models[1].name, "nomic-embed-text:latest");
        assert_eq!(s.total_size, 2_874_000_000);
        assert_eq!(s.models[0].parameter_size.as_deref(), Some("4.0B"));
        assert!(has_model(&s.models, "qwen3:4b"));
        assert!(has_model(&s.models, "nomic-embed-text"));
        assert!(!has_model(&s.models, "qwen3:8b"));
    }

    #[test]
    fn ollama_bad() {
        assert!(!parse_ollama_tags(200, "nope").up);
        assert!(!parse_ollama_tags(404, "{}").up);
        let empty = parse_ollama_tags(200, r#"{"models": []}"#);
        assert!(empty.up && empty.models.is_empty());
    }

    #[test]
    fn tray_line_and_bytes() {
        assert_eq!(status_line(true, false, false), "Backend: running  \u{b7}  Ollama: stopped");
        assert!(status_line(false, true, true).contains("starting"));
        assert_eq!(human_bytes(512), "512 B");
        assert_eq!(human_bytes(2_600_000_000), "2.6 GB");
    }
}
