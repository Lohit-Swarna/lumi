//! WebSocket client for the session stream (`/api/extension/sessions/{id}/stream`): sends PCM
//! frames as binary messages, reconnects with backoff, keeps up to 30 s of audio while offline,
//! and passes `speak` / end-of-session events back.

use super::{CaptureEvent, EventSink, Meters};
use futures_util::{SinkExt, StreamExt};
use std::collections::VecDeque;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc::UnboundedReceiver, watch};
use tokio_tungstenite::tungstenite::Message;

/// Audio kept while disconnected (bytes of 16 kHz PCM16 = 32 000 B/s).
const MAX_PENDING_BYTES: usize = 32_000 * 30;

pub struct StreamHandle {
    ctl: watch::Sender<Option<bool>>,
    done: std::sync::mpsc::Receiver<()>,
}

impl StreamHandle {
    /// Stop the stream; `end_session` sends `{"type":"stop"}` first. Waits up to 3 s.
    pub fn stop(self, end_session: bool) {
        let _ = self.ctl.send(Some(end_session));
        let _ = self.done.recv_timeout(Duration::from_secs(3));
    }
}

pub fn backoff(attempt: u32) -> Duration {
    Duration::from_millis((500u64 << attempt.min(4)).min(8_000))
}

fn push_pending(pending: &mut VecDeque<Vec<u8>>, bytes: &mut usize, frame: Vec<u8>) {
    *bytes += frame.len();
    pending.push_back(frame);
    while *bytes > MAX_PENDING_BYTES {
        if let Some(f) = pending.pop_front() {
            *bytes -= f.len();
        } else {
            break;
        }
    }
}

/// Handle a text message from the server.
pub fn parse_server_message(text: &str) -> Option<CaptureEvent> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    match v.get("type")?.as_str()? {
        "speak" => {
            let d = v.get("data")?;
            Some(CaptureEvent::Speak {
                wav_b64: d.get("wav_b64")?.as_str()?.to_string(),
                text: d.get("text").and_then(|t| t.as_str()).unwrap_or("").to_string(),
            })
        }
        "status" => {
            let d = v.get("data")?;
            let st = d.get("status")?.as_str()?;
            let detail = d.get("status_detail").and_then(|x| x.as_str()).unwrap_or("").to_ascii_lowercase();
            if matches!(st, "ended" | "failed") && detail.contains("stopped listening") {
                return Some(CaptureEvent::StoppedListening);
            }
            matches!(st, "ended" | "failed").then_some(CaptureEvent::Ended)
        }
        "stopped_listening" => Some(CaptureEvent::StoppedListening),
        _ => None,
    }
}

/// Sent once on every connection before tagged frames (contract v4, stream protocol addition).
pub const TAGGED_FORMAT_MSG: &str = r#"{"type":"audio_format","tagged":true}"#;

pub fn spawn(url: String, rx: UnboundedReceiver<Vec<u8>>, events: EventSink, meters: Arc<Meters>) -> StreamHandle {
    spawn_with(url, rx, events, meters, false)
}

pub fn spawn_with(url: String, mut rx: UnboundedReceiver<Vec<u8>>, events: EventSink, _meters: Arc<Meters>, tagged: bool) -> StreamHandle {
    let (ctl, mut ctl_rx) = watch::channel::<Option<bool>>(None);
    let (done_tx, done) = std::sync::mpsc::channel();
    tauri::async_runtime::spawn(async move {
        let mut pending: VecDeque<Vec<u8>> = VecDeque::new();
        let mut pending_bytes = 0usize;
        let mut attempt = 0u32;
        let mut audio_open = true;
        'outer: loop {
            if ctl_rx.borrow().is_some() {
                break;
            }
            let conn = tokio::time::timeout(Duration::from_secs(5), tokio_tungstenite::connect_async(url.as_str())).await;
            let mut ws = match conn {
                Ok(Ok((ws, _))) => ws,
                other => {
                    let err = match other {
                        Ok(Err(e)) => e.to_string(),
                        _ => "timeout".to_string(),
                    };
                    events(CaptureEvent::Disconnected { error: err });
                    // keep buffering while we wait
                    let wait = tokio::time::sleep(backoff(attempt));
                    tokio::pin!(wait);
                    attempt += 1;
                    loop {
                        tokio::select! {
                            _ = &mut wait => break,
                            f = rx.recv(), if audio_open => match f {
                                Some(f) => push_pending(&mut pending, &mut pending_bytes, f),
                                None => audio_open = false,
                            },
                            _ = ctl_rx.changed() => break 'outer,
                        }
                    }
                    continue;
                }
            };
            attempt = 0;
            if tagged && ws.send(Message::Text(TAGGED_FORMAT_MSG.into())).await.is_err() {
                continue;
            }
            events(CaptureEvent::Connected);
            // flush what was recorded while offline
            let mut failed = false;
            while let Some(f) = pending.pop_front() {
                pending_bytes -= f.len();
                if ws.send(Message::Binary(f.into())).await.is_err() {
                    failed = true;
                    break;
                }
            }
            if failed {
                continue;
            }
            let mut ping = tokio::time::interval(Duration::from_secs(20));
            ping.tick().await;
            loop {
                tokio::select! {
                    f = rx.recv(), if audio_open => match f {
                        Some(f) => {
                            if let Err(e) = ws.send(Message::Binary(f.clone().into())).await {
                                push_pending(&mut pending, &mut pending_bytes, f);
                                events(CaptureEvent::Disconnected { error: e.to_string() });
                                continue 'outer;
                            }
                        }
                        None => audio_open = false,
                    },
                    m = ws.next() => match m {
                        Some(Ok(Message::Text(t))) => {
                            if let Some(ev) = parse_server_message(t.as_str()) {
                                let ended = ev == CaptureEvent::Ended;
                                events(ev);
                                if ended {
                                    let _ = ws.close(None).await;
                                    break 'outer;
                                }
                            }
                        }
                        Some(Ok(Message::Close(_))) | None | Some(Err(_)) => {
                            events(CaptureEvent::Disconnected { error: "connection closed".into() });
                            continue 'outer;
                        }
                        _ => {}
                    },
                    _ = ping.tick() => {
                        let _ = ws.send(Message::Text(r#"{"type":"ping"}"#.into())).await;
                    }
                    _ = ctl_rx.changed() => {
                        let end = ctl_rx.borrow().unwrap_or(false);
                        // send what the mixer already produced, then stop
                        while let Ok(f) = rx.try_recv() {
                            let _ = ws.send(Message::Binary(f.into())).await;
                        }
                        if end {
                            let _ = ws.send(Message::Text(r#"{"type":"stop"}"#.into())).await;
                        }
                        let _ = ws.close(None).await;
                        break 'outer;
                    }
                }
            }
        }
        let _ = done_tx.send(());
    });
    StreamHandle { ctl, done }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_caps() {
        assert_eq!(backoff(0), Duration::from_millis(500));
        assert_eq!(backoff(3), Duration::from_millis(4000));
        assert_eq!(backoff(10), Duration::from_millis(8000));
    }

    #[test]
    fn pending_audio_is_bounded() {
        let mut p = VecDeque::new();
        let mut b = 0;
        for _ in 0..400 {
            push_pending(&mut p, &mut b, vec![0u8; 3200]);
        }
        assert!(b <= MAX_PENDING_BYTES);
        assert_eq!(b, p.iter().map(|f| f.len()).sum::<usize>());
    }

    /// Tagged mode: the format message comes first on every connection, then the tagged frames.
    #[test]
    fn tagged_stream_announces_its_format() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            let (got_tx, mut got_rx) = tokio::sync::mpsc::unbounded_channel::<Message>();
            tokio::spawn(async move {
                let (sock, _) = listener.accept().await.unwrap();
                let mut ws = tokio_tungstenite::accept_async(sock).await.unwrap();
                while let Some(Ok(m)) = ws.next().await {
                    let _ = got_tx.send(m);
                }
            });
            let (tx, rx) = tokio::sync::mpsc::unbounded_channel::<Vec<u8>>();
            let h = spawn_with(format!("ws://{addr}/s"), rx, Arc::new(|_| {}), Arc::default(), true);
            tx.send(vec![b'm', 1, 0]).unwrap();
            tx.send(vec![b's', 2, 0]).unwrap();
            tokio::time::sleep(Duration::from_millis(400)).await;
            tokio::task::spawn_blocking(move || h.stop(false)).await.unwrap();
            let mut msgs = Vec::new();
            while let Ok(m) = got_rx.try_recv() {
                msgs.push(m);
            }
            assert!(matches!(&msgs[0], Message::Text(t) if t.as_str() == TAGGED_FORMAT_MSG), "{msgs:?}");
            assert!(matches!(&msgs[1], Message::Binary(b) if b[0] == b'm'));
            assert!(matches!(&msgs[2], Message::Binary(b) if b[0] == b's'));
        });
    }

    #[test]
    fn server_messages() {
        assert_eq!(
            parse_server_message(r#"{"type":"speak","data":{"wav_b64":"UklG","text":"Hi","interaction_id":3}}"#),
            Some(CaptureEvent::Speak { wav_b64: "UklG".into(), text: "Hi".into() })
        );
        assert_eq!(parse_server_message(r#"{"type":"status","meeting_id":"m","data":{"status":"ended"}}"#), Some(CaptureEvent::Ended));
        assert_eq!(parse_server_message(r#"{"type":"status","data":{"status":"in_meeting"}}"#), None);
        assert_eq!(parse_server_message(r#"{"type":"segment","data":{}}"#), None);
        assert_eq!(parse_server_message("not json"), None);
        assert_eq!(parse_server_message(r#"{"type":"stopped_listening","meeting_id":"m","data":{"by":"Sam"}}"#), Some(CaptureEvent::StoppedListening));
        assert_eq!(
            parse_server_message(r#"{"type":"status","data":{"status":"ended","status_detail":"Stopped listening (asked by Sam)"}}"#),
            Some(CaptureEvent::StoppedListening)
        );
    }

    /// Full round trip against a local WebSocket server: frames arrive, a dropped connection is
    /// re-established, and stop sends {"type":"stop"}.
    #[test]
    fn streams_reconnects_and_stops() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            let (got_tx, mut got_rx) = tokio::sync::mpsc::unbounded_channel::<(u32, Message)>();
            tokio::spawn(async move {
                let mut conn_no = 0u32;
                while let Ok((sock, _)) = listener.accept().await {
                    conn_no += 1;
                    let n = conn_no;
                    let got = got_tx.clone();
                    tokio::spawn(async move {
                        let mut ws = tokio_tungstenite::accept_async(sock).await.unwrap();
                        let mut count = 0;
                        while let Some(Ok(m)) = ws.next().await {
                            count += 1;
                            let _ = got.send((n, m));
                            // drop the first connection after 3 messages
                            if n == 1 && count == 3 {
                                return;
                            }
                        }
                    });
                }
            });
            let (tx, rx) = tokio::sync::mpsc::unbounded_channel::<Vec<u8>>();
            let evs: Arc<std::sync::Mutex<Vec<CaptureEvent>>> = Default::default();
            let e2 = evs.clone();
            let h = spawn(format!("ws://{addr}/stream"), rx, Arc::new(move |e| e2.lock().unwrap().push(e)), Arc::default());
            for i in 0..10u8 {
                tx.send(vec![i; 3200]).unwrap();
                tokio::time::sleep(Duration::from_millis(30)).await;
            }
            tokio::time::sleep(Duration::from_millis(1500)).await;
            tokio::task::spawn_blocking(move || h.stop(true)).await.unwrap();
            tokio::time::sleep(Duration::from_millis(300)).await;
            let mut msgs = Vec::new();
            while let Ok(m) = got_rx.try_recv() {
                msgs.push(m);
            }
            let binaries: Vec<u8> = msgs
                .iter()
                .filter_map(|(_, m)| if let Message::Binary(b) = m { Some(b[0]) } else { None })
                .collect();
            // every frame arrives once the second connection is up (the one being sent when the
            // first connection dropped may be lost or kept, both are fine)
            for i in 5..10u8 {
                assert!(binaries.contains(&i), "frame {i} missing: {binaries:?}");
            }
            assert!(msgs.iter().any(|(n, _)| *n == 2), "no reconnect");
            assert!(msgs.iter().any(|(_, m)| matches!(m, Message::Text(t) if t.as_str() == r#"{"type":"stop"}"#)));
            let evs = evs.lock().unwrap();
            assert!(evs.iter().filter(|e| **e == CaptureEvent::Connected).count() >= 2);
        });
    }
}
