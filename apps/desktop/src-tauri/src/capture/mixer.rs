//! Every 100 ms, turns the 16 kHz sources into PCM16 frames for the stream: one frame per source,
//! each starting with its tag byte (v4, "tagged" frames: `m` = this computer's microphone, which
//! the engine labels "You"; `s` = system audio, "Others"), or, for an engine from before v4, one
//! mixed frame without a tag.

use super::resample::{rms, to_pcm16le};
use super::sources::Fifo;
use super::Meters;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::mpsc::UnboundedSender;

pub struct Input {
    pub fifo: Fifo,
    /// system audio (ducked while Lumi itself speaks)
    pub system: bool,
}

/// Tag byte of a source in a tagged frame (contract v4, stream protocol addition).
pub const TAG_MIC: u8 = b'm';
pub const TAG_SYSTEM: u8 = b's';
pub const TAG_MIXED: u8 = 0;

impl Input {
    pub fn tag(&self) -> u8 {
        if self.system {
            TAG_SYSTEM
        } else {
            TAG_MIC
        }
    }
}

/// `tag` followed by the PCM16 little-endian samples.
pub fn tagged_frame(tag: u8, samples: &[f32]) -> Vec<u8> {
    let pcm = to_pcm16le(samples);
    let mut f = Vec::with_capacity(pcm.len() + 1);
    f.push(tag);
    f.extend_from_slice(&pcm);
    f
}

/// The mixer runs on its own clock: it emits exactly 16 000 samples per second of wall time, so
/// the stream rate is right even when one source is late or delivers in bursts. It plays this far
/// behind real time so sources that deliver in chunks are not padded with silence.
pub const PREBUFFER: usize = 3_200; // 200 ms
/// A source more than this ahead of the output clock is trimmed (keeps the latency bounded).
pub const MAX_BACKLOG: usize = 8_000; // 500 ms

/// Samples to emit now: what the clock says minus what was already sent.
pub fn due(elapsed_samples: u64, emitted: u64) -> usize {
    elapsed_samples.saturating_sub(PREBUFFER as u64).saturating_sub(emitted) as usize
}

/// For one source with `len` queued samples, when `n` are due: how many to drop first (too far
/// behind real time) and how many to take.
pub fn plan(len: usize, n: usize) -> (usize, usize) {
    let drop = len.saturating_sub(n + MAX_BACKLOG);
    let take = (len - drop).min(n);
    (drop, take)
}

/// Sum with gains and a soft limiter.
pub fn mix_into(out: &mut [f32], src: &[f32], gain: f32) {
    for (o, s) in out.iter_mut().zip(src) {
        *o += s * gain;
    }
}

pub fn limit(x: f32) -> f32 {
    let a = x.abs();
    if a <= 0.9 {
        x
    } else {
        // smooth knee from 0.9 to 1.0
        let over = a - 0.9;
        x.signum() * (0.9 + 0.1 * (over / (over + 0.1)))
    }
}

pub fn spawn(
    inputs: Vec<Input>,
    tx: UnboundedSender<Vec<u8>>,
    stop: Arc<AtomicBool>,
    meters: Arc<Meters>,
    tick: Duration,
    tagged: bool,
) -> std::thread::JoinHandle<()> {
    std::thread::Builder::new()
        .name("lumi-mixer".into())
        .spawn(move || {
            let start = Instant::now();
            let mut next = start + tick;
            let mut emitted: u64 = 0;
            let mut mix: Vec<f32> = Vec::new();
            let mut tmp: Vec<f32> = Vec::new();
            let mut frames: Vec<Vec<u8>> = Vec::new();
            while !stop.load(Ordering::Relaxed) {
                let now = Instant::now();
                if next > now {
                    std::thread::sleep(next - now);
                }
                next += tick;
                let elapsed = (start.elapsed().as_secs_f64() * super::sources::OUT_RATE as f64) as u64;
                let n = due(elapsed, emitted).min(super::sources::OUT_RATE as usize);
                if n < 160 {
                    continue; // less than 10 ms: wait for the next tick
                }
                emitted += n as u64;
                mix.clear();
                mix.resize(n, 0.0);
                let duck = meters.playing.load(Ordering::Relaxed);
                frames.clear();
                for inp in &inputs {
                    tmp.clear();
                    {
                        let mut q = inp.fifo.lock().unwrap();
                        let (drop, take) = plan(q.len(), n);
                        q.drain(..drop);
                        tmp.extend(q.drain(..take));
                    }
                    let gain = if inp.system && duck { 0.05 } else { 1.0 };
                    mix_into(&mut mix, &tmp, gain);
                    if tagged {
                        // each source keeps the clock: a late source is padded with silence
                        tmp.resize(n, 0.0);
                        for x in tmp.iter_mut() {
                            *x = limit(*x * gain);
                        }
                        frames.push(tagged_frame(inp.tag(), &tmp));
                    }
                }
                for x in mix.iter_mut() {
                    *x = limit(*x);
                }
                meters.set_level(rms(&mix));
                meters.sent_samples.fetch_add(n as u64, Ordering::Relaxed);
                if !tagged {
                    frames.push(to_pcm16le(&mix));
                }
                if frames.drain(..).any(|f| tx.send(f).is_err()) {
                    break;
                }
            }
        })
        .expect("spawn mixer")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capture::sources::{new_fifo, push};

    #[test]
    fn clocked_output() {
        // nothing during the prebuffer, then exactly what the clock says
        assert_eq!(due(1_600, 0), 0);
        assert_eq!(due(4_800, 0), 1_600);
        assert_eq!(due(4_800, 1_600), 0);
        assert_eq!(due(16_000 + PREBUFFER as u64, 0), 16_000);
        // a source with enough data gives n, a late one gives what it has (padded by the mixer),
        // one far ahead is trimmed so latency stays bounded
        assert_eq!(plan(5_000, 1_600), (0, 1_600));
        assert_eq!(plan(700, 1_600), (0, 700));
        assert_eq!(plan(20_000, 1_600), (20_000 - 1_600 - MAX_BACKLOG, 1_600));
        assert_eq!(plan(0, 1_600), (0, 0));
    }

    #[test]
    fn limiter_is_smooth_and_bounded() {
        assert_eq!(limit(0.5), 0.5);
        assert!(limit(5.0) < 1.0 && limit(5.0) > 0.99);
        assert!(limit(-1.2) > -1.0);
        assert!(limit(0.91) > limit(0.9));
    }

    #[test]
    fn mixes_two_sources_into_pcm() {
        let a = new_fifo();
        let b = new_fifo();
        push(&a, &vec![0.25; 4800]);
        push(&b, &vec![0.25; 4800]);
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let stop = Arc::new(AtomicBool::new(false));
        let meters = Arc::new(Meters::default());
        let t0 = Instant::now();
        let h = spawn(
            vec![Input { fifo: a, system: false }, Input { fifo: b, system: true }],
            tx,
            stop.clone(),
            meters.clone(),
            Duration::from_millis(100),
            false,
        );
        let mut got = Vec::new();
        let mut waited = Duration::ZERO;
        // the level of the frame we got: read it as the frame arrives, because the mixer keeps
        // ticking until it sees `stop`, and on a slow machine a later tick (silence, once both
        // queues are drained) can overwrite it before the thread is joined
        let mut level = 0.0;
        let deadline = Instant::now() + Duration::from_secs(3);
        while got.is_empty() && Instant::now() < deadline {
            if let Ok(f) = rx.try_recv() {
                level = meters.level();
                got = f;
                waited = t0.elapsed();
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        stop.store(true, Ordering::Relaxed);
        h.join().unwrap();
        // The first frame comes after the 200 ms prebuffer and holds what the clock says is due:
        // about 100 ms of audio when the ticks are on time. On a busy machine a tick can wake late,
        // so the frame can be shorter (the overshoot past 200 ms, at least 10 ms) or longer; it can
        // never hold more than the wall time since the start, minus the prebuffer.
        let max = ((waited.as_secs_f64() * crate::capture::sources::OUT_RATE as f64) as usize).saturating_sub(PREBUFFER);
        assert!(got.len() >= 2 * 160 && got.len() <= 2 * max, "{} bytes after {waited:?}", got.len());
        let s = i16::from_le_bytes([got[0], got[1]]);
        assert!((s as i32 - 16384).abs() < 2, "{s}");
        // both sources queued 4 800 samples, so a frame up to that long is all signal
        if got.len() <= 2 * 4_800 {
            assert!((level - 0.5).abs() < 0.01, "level {level}");
        }
    }

    #[test]
    fn tagged_frames_keep_the_sources_apart() {
        let mic = new_fifo();
        let sys = new_fifo();
        push(&mic, &vec![0.25; 4800]);
        push(&sys, &vec![-0.5; 4800]);
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let stop = Arc::new(AtomicBool::new(false));
        let meters = Arc::new(Meters::default());
        let h = spawn(
            vec![Input { fifo: mic, system: false }, Input { fifo: sys, system: true }],
            tx,
            stop.clone(),
            meters.clone(),
            Duration::from_millis(100),
            true,
        );
        let mut got: Vec<Vec<u8>> = Vec::new();
        let deadline = Instant::now() + Duration::from_secs(3);
        while got.len() < 2 && Instant::now() < deadline {
            if let Ok(f) = rx.try_recv() {
                got.push(f);
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        stop.store(true, Ordering::Relaxed);
        h.join().unwrap();
        assert_eq!(got.len(), 2);
        assert_eq!(got[0][0], TAG_MIC);
        assert_eq!(got[1][0], TAG_SYSTEM);
        // same length (same clock), odd (tag + PCM16), and not mixed
        assert_eq!(got[0].len(), got[1].len());
        assert_eq!(got[0].len() % 2, 1);
        let s = |f: &Vec<u8>| i16::from_le_bytes([f[1], f[2]]);
        assert!((s(&got[0]) as i32 - 8192).abs() < 2, "{}", s(&got[0]));
        assert!((s(&got[1]) as i32 + 16384).abs() < 2, "{}", s(&got[1]));
        assert_eq!(tagged_frame(TAG_MIXED, &[0.0])[0], 0);
    }
}
