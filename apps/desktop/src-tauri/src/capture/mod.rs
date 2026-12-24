//! "Listen on this computer": capture the microphone and what the user hears, mix them, convert to
//! 16 kHz mono PCM16 and stream them to the backend's session WebSocket (the extension stream
//! protocol), reconnecting when the connection drops.

pub mod mixer;
pub mod playback;
#[cfg(target_os = "linux")]
pub mod pulse;
pub mod resample;
#[cfg(target_os = "macos")]
pub mod sck;
pub mod sources;
pub mod stream;

use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Duration;

#[derive(Clone, Debug)]
pub struct CaptureConfig {
    /// `ws://127.0.0.1:8000/api/extension/sessions/<id>/stream?token=...`
    pub ws_url: String,
    pub mic_device: Option<String>,
    pub mic: bool,
    pub system_audio: bool,
    /// v4: send each source separately with its tag (`m` microphone = "You", `s` system audio =
    /// "Others") after `{"type":"audio_format","tagged":true}`; false = one mixed stream (engines
    /// from before v4).
    pub tagged: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CaptureEvent {
    Connected,
    Disconnected { error: String },
    /// `speak` command from the backend (WAV in base64).
    Speak { wav_b64: String, text: String },
    /// The backend says the session ended (status ended).
    Ended,
    /// A source could not start (e.g. no system audio on macOS); capture goes on with the others.
    SourceWarning { message: String },
    /// macOS: system audio needs the "Screen & System Audio Recording" permission.
    NeedsScreenPermission,
    /// v4: someone said "Lumi, stop listening" (the engine stopped transcribing).
    StoppedListening,
}

pub type EventSink = Arc<dyn Fn(CaptureEvent) + Send + Sync>;

/// Shared state between capture threads and the UI.
#[derive(Default)]
pub struct Meters {
    /// RMS of the last mixed 100 ms, as f32 bits.
    level: AtomicU32,
    /// total samples sent (16 kHz)
    pub sent_samples: std::sync::atomic::AtomicU64,
    /// Lumi's own voice is playing: duck the system audio so it is not transcribed.
    pub playing: AtomicBool,
}

impl Meters {
    pub fn level(&self) -> f32 {
        f32::from_bits(self.level.load(Ordering::Relaxed))
    }
    pub fn set_level(&self, v: f32) {
        self.level.store(v.to_bits(), Ordering::Relaxed)
    }
}

pub struct Capture {
    stop: Arc<AtomicBool>,
    pub meters: Arc<Meters>,
    threads: Vec<std::thread::JoinHandle<()>>,
    stream: stream::StreamHandle,
    pub sources: Vec<String>,
}

impl Capture {
    /// Start the sources, the mixer and the stream. Fails only when no source could start.
    pub fn start(cfg: CaptureConfig, events: EventSink) -> Result<Self, String> {
        let stop = Arc::new(AtomicBool::new(false));
        let meters = Arc::new(Meters::default());
        let mut fifos = Vec::new();
        let mut threads = Vec::new();
        let mut labels = Vec::new();
        let mut warnings = Vec::new();

        if cfg.mic {
            let f = sources::new_fifo();
            match sources::start_mic(cfg.mic_device.clone(), f.clone(), stop.clone()) {
                Ok(h) => {
                    labels.push(h.label);
                    threads.push(h.thread);
                    fifos.push(mixer::Input { fifo: f, system: false });
                }
                Err(e) => warnings.push(format!("microphone: {e}")),
            }
        }
        if cfg.system_audio {
            let f = sources::new_fifo();
            match sources::start_system(f.clone(), stop.clone()) {
                Ok(h) => {
                    labels.push(h.label);
                    threads.push(h.thread);
                    fifos.push(mixer::Input { fifo: f, system: true });
                }
                Err(e) if e == sources::SCREEN_PERMISSION_ERROR => {
                    events(CaptureEvent::NeedsScreenPermission);
                    warnings.push("system audio needs the screen recording permission".into());
                }
                Err(e) => warnings.push(e),
            }
        }
        if fifos.is_empty() {
            stop.store(true, Ordering::Relaxed);
            return Err(if warnings.is_empty() { "no audio source enabled".into() } else { warnings.join("; ") });
        }
        for w in warnings {
            log::warn!("capture: {w}");
            events(CaptureEvent::SourceWarning { message: w });
        }
        log::info!("capture sources: {labels:?}");

        let (tx, rx) = tokio::sync::mpsc::unbounded_channel::<Vec<u8>>();
        threads.push(mixer::spawn(fifos, tx, stop.clone(), meters.clone(), Duration::from_millis(100), cfg.tagged));
        let stream = stream::spawn_with(cfg.ws_url.clone(), rx, events, meters.clone(), cfg.tagged);
        Ok(Self { stop, meters, threads, stream, sources: labels })
    }

    /// Stop capturing. With `end_session` the backend is told to finalise the meeting
    /// (`{"type":"stop"}`); otherwise the connection is just closed.
    pub fn stop(self, end_session: bool) {
        self.stop.store(true, Ordering::Relaxed);
        self.stream.stop(end_session);
        for t in self.threads {
            let _ = t.join();
        }
    }
}
