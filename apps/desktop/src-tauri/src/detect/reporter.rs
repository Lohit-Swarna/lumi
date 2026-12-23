//! The real signal provider (processes + microphone + window titles) and the polling thread.

use super::{mic, process::ProcessLister, titles, DetectEvent, Detector, SignalProvider, Snapshot, POLL_INTERVAL_MS};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Signals of this computer.
pub struct SystemSignals {
    procs: ProcessLister,
    self_pid: u32,
    capturing: Arc<AtomicBool>,
}

impl SystemSignals {
    pub fn new(capturing: Arc<AtomicBool>) -> Self {
        Self { procs: ProcessLister::default(), self_pid: std::process::id(), capturing }
    }
}

impl SignalProvider for SystemSignals {
    fn snapshot(&mut self) -> Snapshot {
        let procs = self.procs.list();
        let mic = mic::mic_state();
        let names: HashMap<u32, String> = procs.iter().map(|p| (p.pid, p.name.clone())).collect();
        let mut windows = titles::list_windows();
        for w in windows.iter_mut() {
            if w.owner.is_empty() {
                if let Some(n) = w.pid.and_then(|p| names.get(&p)) {
                    w.owner = n.clone();
                }
            }
        }
        // macOS attribution gives pids only: name them from the process list.
        let mic = match mic {
            super::MicState::Users(users) => super::MicState::Users(
                users
                    .into_iter()
                    .map(|mut u| {
                        if u.name.is_empty() {
                            if let Some(n) = u.pid.and_then(|p| names.get(&p)) {
                                u.name = n.clone();
                            }
                        }
                        u
                    })
                    .collect(),
            ),
            other => other,
        };
        Snapshot { procs, mic, windows, self_pid: self.self_pid, self_capturing: self.capturing.load(Ordering::Relaxed) }
    }
}

/// Control of the polling thread.
#[derive(Clone, Default)]
pub struct DetectControl {
    pub stop: Arc<AtomicBool>,
    /// Not polling while paused (no reports, no CPU), e.g. before onboarding is done.
    pub paused: Arc<AtomicBool>,
}

/// Poll `provider` every 2 s on its own thread and hand events to `on_event`.
pub fn spawn(
    mut provider: Box<dyn SignalProvider>,
    ctl: DetectControl,
    interval: Duration,
    on_event: impl Fn(DetectEvent) + Send + 'static,
) -> std::thread::JoinHandle<()> {
    std::thread::Builder::new()
        .name("lumi-detect".into())
        .spawn(move || {
            let t0 = Instant::now();
            let mut det = Detector::new();
            while !ctl.stop.load(Ordering::Relaxed) {
                if ctl.paused.load(Ordering::Relaxed) {
                    // no polling while paused; a meeting that is still running afterwards simply
                    // continues, one that stopped ends on the next poll (its signals are older
                    // than the end delay)
                } else {
                    let snap = provider.snapshot();
                    for e in det.step(&snap, t0.elapsed().as_millis() as u64) {
                        on_event(e);
                    }
                }
                std::thread::sleep(interval);
            }
        })
        .expect("spawn detection thread")
}

pub fn default_interval() -> Duration {
    Duration::from_millis(POLL_INTERVAL_MS)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::detect::{norm_name, MicState, MicUser, ProcInfo};
    use std::sync::mpsc;

    /// Fake provider that replays a script of snapshots.
    struct Script(Vec<Snapshot>, usize);
    impl SignalProvider for Script {
        fn snapshot(&mut self) -> Snapshot {
            let s = self.0[self.1.min(self.0.len() - 1)].clone();
            self.1 += 1;
            s
        }
    }

    #[test]
    fn thread_reports_start_and_end_with_fake_signals() {
        let zoom = Snapshot {
            procs: vec![ProcInfo { pid: 7, name: "zoom".into() }],
            mic: MicState::Users(vec![MicUser { pid: Some(7), name: norm_name("zoom") }]),
            self_pid: 1,
            ..Default::default()
        };
        let quiet = Snapshot { mic: MicState::Idle, ..zoom.clone() };
        // with a 10 ms poll the debounce (3 s) and end (20 s) are counted in wall time, so run
        // the logic through Detector directly with a virtual clock instead
        let mut d = Detector::new();
        let mut ev = Vec::new();
        for i in 0..5u64 {
            ev.extend(d.step(&zoom, i * 2000));
        }
        for i in 5..20u64 {
            ev.extend(d.step(&quiet, i * 2000));
        }
        assert!(matches!(ev.first(), Some(DetectEvent::Started { .. })));
        assert!(matches!(ev.last(), Some(DetectEvent::Ended { .. })));

        // and the thread itself delivers events and stops
        let (tx, rx) = mpsc::channel();
        let ctl = DetectControl::default();
        let h = spawn(Box::new(Script(vec![zoom], 0)), ctl.clone(), Duration::from_millis(5), move |e| {
            let _ = tx.send(e);
        });
        std::thread::sleep(Duration::from_millis(60));
        ctl.stop.store(true, Ordering::Relaxed);
        h.join().unwrap();
        // 60 ms is below the 3 s debounce: nothing reported
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn system_signals_snapshot_does_not_panic() {
        let mut s = SystemSignals::new(Arc::new(AtomicBool::new(false)));
        let snap = s.snapshot();
        assert!(snap.procs.iter().any(|p| p.pid == std::process::id()));
    }
}
