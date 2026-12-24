//! Real (not simulated) tests on Linux. They need an X server, a PulseAudio/PipeWire server with a
//! default sink and source, `pacat`/`parec` and `espeak-ng`, so they are #[ignore]d; run them with
//! `scripts/linux-real-tests.sh`, which sets that up in a container (Xvfb + PulseAudio null devices).
#![cfg(target_os = "linux")]

use futures_util::StreamExt;
use lumi_desktop_lib::capture::{Capture, CaptureConfig, CaptureEvent};
use lumi_desktop_lib::detect::reporter::SystemSignals;
use lumi_desktop_lib::detect::{candidates, DetectEvent, Detector, MeetingApp, MicState, SignalProvider};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio_tungstenite::tungstenite::Message;

fn which(name: &str) -> std::path::PathBuf {
    let out = Command::new("sh").arg("-c").arg(format!("command -v {name}")).output().expect("sh");
    let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
    assert!(!p.is_empty(), "{name} not installed");
    std::fs::canonicalize(p).unwrap()
}

/// A process named like a meeting app that records from the default microphone.
fn fake_meeting_app(dir: &std::path::Path, name: &str) -> Child {
    let exe = dir.join(name);
    std::fs::copy(which("pacat"), &exe).unwrap();
    Command::new(&exe)
        .args(["--record", "--rate=48000", "--channels=1"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("start fake meeting app")
}

/// A top-level X11 window with this title (like a browser tab with Google Meet).
struct XWindow {
    conn: x11rb::rust_connection::RustConnection,
    win: u32,
}

impl XWindow {
    fn open(title: &str) -> Self {
        use x11rb::connection::Connection;
        use x11rb::protocol::xproto::{AtomEnum, ConnectionExt, CreateWindowAux, PropMode, WindowClass};
        use x11rb::wrapper::ConnectionExt as _;
        let (conn, screen) = x11rb::connect(None).expect("X display");
        let root = conn.setup().roots[screen].root;
        let win = conn.generate_id().unwrap();
        conn.create_window(0, win, root, 100, 100, 640, 360, 0, WindowClass::INPUT_OUTPUT, 0, &CreateWindowAux::new().background_pixel(0x202124))
            .unwrap();
        let utf8 = conn.intern_atom(false, b"UTF8_STRING").unwrap().reply().unwrap().atom;
        let net_name = conn.intern_atom(false, b"_NET_WM_NAME").unwrap().reply().unwrap().atom;
        let net_pid = conn.intern_atom(false, b"_NET_WM_PID").unwrap().reply().unwrap().atom;
        conn.change_property8(PropMode::REPLACE, win, AtomEnum::WM_NAME, AtomEnum::STRING, title.as_bytes()).unwrap();
        conn.change_property8(PropMode::REPLACE, win, net_name, utf8, title.as_bytes()).unwrap();
        // pretend to be another process (a browser): pid 1 is not us
        conn.change_property32(PropMode::REPLACE, win, net_pid, AtomEnum::CARDINAL, &[1]).unwrap();
        conn.map_window(win).unwrap();
        conn.flush().unwrap();
        Self { conn, win }
    }

    fn close(self) {
        use x11rb::connection::Connection;
        use x11rb::protocol::xproto::ConnectionExt;
        let _ = self.conn.destroy_window(self.win);
        let _ = self.conn.flush();
    }
}

fn poll_until(det: &mut Detector, sig: &mut SystemSignals, t0: Instant, limit: Duration, mut done: impl FnMut(&[DetectEvent]) -> bool) -> Vec<DetectEvent> {
    let mut all = Vec::new();
    let end = Instant::now() + limit;
    while Instant::now() < end {
        let snap = sig.snapshot();
        let ev = det.step(&snap, t0.elapsed().as_millis() as u64);
        for e in &ev {
            eprintln!("[{:>5.1}s] {e:?}", t0.elapsed().as_secs_f32());
        }
        all.extend(ev);
        if done(&all) {
            break;
        }
        std::thread::sleep(Duration::from_millis(1000));
    }
    all
}

#[test]
#[ignore = "needs X11 + PulseAudio; run scripts/linux-real-tests.sh"]
fn real_detection_fires_and_ends() {
    let dir = tempfile::tempdir().unwrap();
    let capturing = Arc::new(AtomicBool::new(false));
    let mut sig = SystemSignals::new(capturing);
    let mut det = Detector::new();
    let t0 = Instant::now();

    // nothing at the start
    let quiet = poll_until(&mut det, &mut sig, t0, Duration::from_secs(5), |_| false);
    assert!(quiet.is_empty(), "unexpected detections before the test: {quiet:?}");

    let mut zoom = fake_meeting_app(dir.path(), "zoom");
    let window = XWindow::open("Meet - abc-defg-hij - Google Chrome");

    let started = poll_until(&mut det, &mut sig, t0, Duration::from_secs(30), |ev| {
        let has = |app: MeetingApp| ev.iter().any(|e| matches!(e, DetectEvent::Started { app: a, .. } if *a == app));
        has(MeetingApp::Zoom) && has(MeetingApp::GoogleMeet)
    });
    let snap = sig.snapshot();
    eprintln!("mic state while the fake app records: {:?}", snap.mic);
    assert!(matches!(snap.mic, MicState::Users(_)), "microphone use not seen");
    let zoom_start = started.iter().find(|e| matches!(e, DetectEvent::Started { app: MeetingApp::Zoom, .. }));
    let meet_start = started.iter().find(|e| matches!(e, DetectEvent::Started { app: MeetingApp::GoogleMeet, .. }));
    assert!(zoom_start.is_some(), "Zoom (process + microphone) not detected: {started:?}");
    match meet_start {
        Some(DetectEvent::Started { url, .. }) => assert_eq!(url.as_deref(), Some("https://meet.google.com/abc-defg-hij")),
        _ => panic!("Meet window title not detected: {started:?}"),
    }

    // the meeting ends: app quits, window closes -> Ended after ~20 s without signals
    let _ = zoom.kill();
    let _ = zoom.wait();
    window.close();
    let ended_at = Instant::now();
    let ended = poll_until(&mut det, &mut sig, t0, Duration::from_secs(40), |ev| {
        ev.iter().filter(|e| matches!(e, DetectEvent::Ended { .. })).count() >= 2
    });
    let keys: Vec<String> = ended
        .iter()
        .filter_map(|e| if let DetectEvent::Ended { key } = e { Some(key.clone()) } else { None })
        .collect();
    assert!(keys.contains(&"zoom:app".to_string()), "{keys:?}");
    assert!(keys.contains(&"google_meet:abc-defg-hij".to_string()), "{keys:?}");
    let took = ended_at.elapsed();
    assert!(took >= Duration::from_secs(18) && took <= Duration::from_secs(30), "ended after {took:?}");
}

#[test]
#[ignore = "needs PulseAudio + espeak-ng; run scripts/linux-real-tests.sh"]
fn real_capture_streams_speech_at_16k() {
    let rt = tokio::runtime::Runtime::new().unwrap();
    // a local stand-in for the session stream: records (arrival time, samples) per binary frame
    // v4: tagged frames, one per source: (arrival, tag, samples)
    type Frames = Arc<Mutex<Vec<(Instant, u8, Vec<i16>)>>>;
    let frames: Frames = Arc::default();
    let stopped = Arc::new(AtomicBool::new(false));
    let addr = rt.block_on(async {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let (frames, stopped) = (frames.clone(), stopped.clone());
        tokio::spawn(async move {
            while let Ok((sock, _)) = listener.accept().await {
                let (frames, stopped) = (frames.clone(), stopped.clone());
                tokio::spawn(async move {
                    let mut ws = tokio_tungstenite::accept_async(sock).await.unwrap();
                    while let Some(Ok(m)) = ws.next().await {
                        match m {
                            Message::Binary(b) => {
                                assert_eq!(b.len() % 2, 1, "tagged frame = 1 tag byte + PCM16");
                                let s: Vec<i16> = b[1..].chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]])).collect();
                                frames.lock().unwrap().push((Instant::now(), b[0], s));
                            }
                            Message::Text(t) if t.as_str().contains("audio_format") => {
                                assert!(frames.lock().unwrap().is_empty(), "the format message comes before any audio");
                            }
                            Message::Text(t) if t.as_str().contains("\"stop\"") => stopped.store(true, std::sync::atomic::Ordering::SeqCst),
                            _ => {}
                        }
                    }
                });
            }
        });
        addr
    });

    let events: Arc<Mutex<Vec<CaptureEvent>>> = Arc::default();
    let ev2 = events.clone();
    let _guard = rt.enter();
    let t0 = Instant::now();
    let cap = Capture::start(
        CaptureConfig {
            ws_url: format!("ws://{addr}/api/extension/sessions/test/stream"),
            mic_device: None,
            mic: true,
            system_audio: true,
            tagged: true,
        },
        Arc::new(move |e| ev2.lock().unwrap().push(e)),
    )
    .expect("capture starts");
    eprintln!("sources: {:?}", cap.sources);
    assert_eq!(cap.sources.len(), 2, "microphone and system audio");

    // Lumi's own recording streams must not look like a meeting
    std::thread::sleep(Duration::from_millis(1500));
    let mut sig = SystemSignals::new(Arc::new(AtomicBool::new(true)));
    let snap = sig.snapshot();
    eprintln!("mic state while Lumi records: {:?}", snap.mic);
    assert!(candidates(&snap).iter().all(|c| !c.active), "own capture taken for a call: {:?}", candidates(&snap));

    // speech into the default sink (what the user hears)
    let speech_from = Instant::now();
    let status = Command::new(which("espeak-ng"))
        .args(["-a", "180", "-s", "150", "Hey Lumi, what was our churn rate in the third quarter? Please also summarise the action items."])
        .status()
        .expect("espeak-ng");
    assert!(status.success());
    let speech_to = Instant::now();
    std::thread::sleep(Duration::from_millis(1200));
    cap.stop(true);
    let total = t0.elapsed();
    std::thread::sleep(Duration::from_millis(300));

    let frames = frames.lock().unwrap();
    for tag in *b"ms" {
        let samples: usize = frames.iter().filter(|(_, g, _)| *g == tag).map(|(_, _, s)| s.len()).sum();
        let rate = samples as f64 / total.as_secs_f64();
        eprintln!("source {}: {samples} samples in {:.2} s: {rate:.0} samples/s", tag as char, total.as_secs_f64());
        assert!((rate - 16_000.0).abs() < 1_200.0, "rate of {} {rate}", tag as char);
    }

    // the speech was played to the speakers: it is in the system-audio source ("Others")
    let rms = |from: Instant, to: Instant| {
        let (mut acc, mut n) = (0f64, 0usize);
        for (t, g, s) in frames.iter() {
            if *g == b's' && *t >= from && *t <= to {
                acc += s.iter().map(|x| (*x as f64 / 32768.0).powi(2)).sum::<f64>();
                n += s.len();
            }
        }
        if n == 0 { 0.0 } else { (acc / n as f64).sqrt() }
    };
    let silence = rms(t0, speech_from);
    let speech = rms(speech_from + Duration::from_millis(300), speech_to + Duration::from_millis(400));
    eprintln!("rms before speech {silence:.4}, during speech {speech:.4}");
    assert!(silence < 0.01, "noise before speech: {silence}");
    assert!(speech > 0.03, "no speech energy: {speech}");
    assert!(speech > silence * 10.0);
    assert!(stopped.load(std::sync::atomic::Ordering::SeqCst), "stop not sent");
    assert!(events.lock().unwrap().contains(&CaptureEvent::Connected));
}
