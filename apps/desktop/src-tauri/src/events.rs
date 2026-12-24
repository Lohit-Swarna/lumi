//! Subscription to the backend's event stream (`WS /api/ws?meeting=*`): detections, setup
//! progress, meeting status and answers. Reconnects forever with a short backoff; on every
//! (re)connect the companion settings and setup status are fetched again.

use crate::api::Api;
use crate::companion;
use crate::AppState;
use futures_util::StreamExt;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tokio_tungstenite::tungstenite::Message;

/// Parse one event message: `{"type", "meeting_id", "data"}`.
pub fn parse(text: &str) -> Option<(String, String, serde_json::Value)> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    let kind = v.get("type")?.as_str()?.to_string();
    let meeting = v.get("meeting_id").and_then(|m| m.as_str()).unwrap_or("").to_string();
    Some((kind, meeting, v.get("data").cloned().unwrap_or(serde_json::Value::Null)))
}

pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut attempt = 0u32;
        loop {
            let (url, http_ok) = {
                let st = app.state::<AppState>();
                let api = Api::new(st.http.clone(), &st.settings.get());
                let up = st.status.lock().unwrap().backend.up;
                (api.ws_url("/api/ws?meeting=*"), up)
            };
            if !http_ok {
                tokio::time::sleep(Duration::from_secs(1)).await;
                continue;
            }
            match tokio::time::timeout(Duration::from_secs(5), tokio_tungstenite::connect_async(url.as_str())).await {
                Ok(Ok((mut ws, _))) => {
                    attempt = 0;
                    log::info!("connected to backend events");
                    {
                        let a = app.clone();
                        tauri::async_runtime::spawn(async move {
                            companion::refresh_settings(&a).await;
                            companion::refresh_setup(&a).await;
                            companion::refresh_approvals(&a).await;
                        });
                    }
                    while let Some(msg) = ws.next().await {
                        match msg {
                            Ok(Message::Text(t)) => {
                                if let Some((kind, meeting, data)) = parse(t.as_str()) {
                                    companion::on_backend_event(&app, &kind, &meeting, &data);
                                }
                            }
                            Ok(Message::Close(_)) | Err(_) => break,
                            _ => {}
                        }
                    }
                    log::info!("backend events disconnected");
                }
                _ => {
                    attempt += 1;
                }
            }
            tokio::time::sleep(Duration::from_millis((500u64 << attempt.min(4)).min(8000))).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_events() {
        let (k, m, d) = parse(r#"{"type":"meeting_detected","meeting_id":"*","data":{"id":"d1","decision":"ask"}}"#).unwrap();
        assert_eq!(k, "meeting_detected");
        assert_eq!(m, "*");
        assert_eq!(d["decision"], "ask");
        let (k, m, d) = parse(r#"{"type":"ping"}"#).unwrap();
        assert_eq!((k.as_str(), m.as_str(), d), ("ping", "", serde_json::Value::Null));
        assert!(parse("[]").is_none());
    }
}
