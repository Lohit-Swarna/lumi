//! Audio sources: the microphone and "what I hear" (system audio), each converted to 16 kHz mono
//! f32 and pushed into a FIFO that the mixer drains.
//!
//! | OS      | microphone                    | system audio                                         |
//! |---------|-------------------------------|------------------------------------------------------|
//! | Linux   | PulseAudio/PipeWire source    | monitor of the default sink (`@DEFAULT_MONITOR@`)    |
//! | Windows | cpal (WASAPI)                 | cpal WASAPI loopback (input stream on the output)    |
//! | macOS   | cpal (CoreAudio)              | ScreenCaptureKit audio (macOS 13+, `sck.rs`)         |

use super::resample::{downmix, i16_to_f32, Resampler};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

pub const OUT_RATE: u32 = 16_000;
/// Keep at most 10 s per source (when the mixer stalls).
const FIFO_MAX: usize = OUT_RATE as usize * 10;

pub type Fifo = Arc<Mutex<VecDeque<f32>>>;

pub fn new_fifo() -> Fifo {
    Arc::new(Mutex::new(VecDeque::with_capacity(OUT_RATE as usize)))
}

pub fn push(fifo: &Fifo, samples: &[f32]) {
    let mut q = fifo.lock().unwrap();
    q.extend(samples.iter().copied());
    let excess = q.len().saturating_sub(FIFO_MAX);
    if excess > 0 {
        q.drain(..excess);
    }
}

pub struct SourceHandle {
    pub label: String,
    pub thread: JoinHandle<()>,
}

/// Converts device-format chunks to 16 kHz mono and pushes them.
pub struct Converter {
    channels: usize,
    rs: Resampler,
    mono: Vec<f32>,
    out: Vec<f32>,
}

impl Converter {
    pub fn new(rate: u32, channels: usize) -> Self {
        Self { channels: channels.max(1), rs: Resampler::new(rate, OUT_RATE), mono: Vec::new(), out: Vec::new() }
    }

    pub fn push_f32(&mut self, interleaved: &[f32], fifo: &Fifo) {
        self.mono.clear();
        self.out.clear();
        downmix(interleaved, self.channels, &mut self.mono);
        self.rs.process(&self.mono, &mut self.out);
        push(fifo, &self.out);
    }

    pub fn push_i16(&mut self, interleaved: &[i16], fifo: &Fifo) {
        let f: Vec<f32> = interleaved.iter().map(|s| i16_to_f32(*s)).collect();
        self.push_f32(&f, fifo);
    }
}

// ------------------------------------------------------------------------------- cpal (all OS)
fn cpal_thread(
    label: String,
    pick: impl FnOnce() -> Result<(cpal::Device, cpal::SupportedStreamConfig), String> + Send + 'static,
    fifo: Fifo,
    stop: Arc<AtomicBool>,
) -> Result<SourceHandle, String> {
    use cpal::traits::{DeviceTrait, StreamTrait};
    let (tx, rx) = mpsc::channel::<Result<String, String>>();
    let thread_label = label.clone();
    let thread = std::thread::Builder::new()
        .name(format!("lumi-src-{label}"))
        .spawn(move || {
            let opened = (|| -> Result<(cpal::Stream, String), String> {
                let (device, supported) = pick()?;
                let name = device.name().unwrap_or_default();
                let config: cpal::StreamConfig = supported.clone().into();
                let mut conv = Converter::new(config.sample_rate.0, config.channels as usize);
                let err_label = thread_label.clone();
                let on_err = move |e: cpal::StreamError| log::warn!("audio source {err_label}: {e}");
                let stream = match supported.sample_format() {
                    cpal::SampleFormat::F32 => {
                        let f = fifo.clone();
                        device.build_input_stream(&config, move |d: &[f32], _: &_| conv.push_f32(d, &f), on_err, None)
                    }
                    cpal::SampleFormat::I16 => {
                        let f = fifo.clone();
                        device.build_input_stream(&config, move |d: &[i16], _: &_| conv.push_i16(d, &f), on_err, None)
                    }
                    cpal::SampleFormat::U16 => {
                        let f = fifo.clone();
                        device.build_input_stream(
                            &config,
                            move |d: &[u16], _: &_| {
                                let v: Vec<f32> = d.iter().map(|s| (*s as f32 - 32768.0) / 32768.0).collect();
                                conv.push_f32(&v, &f)
                            },
                            on_err,
                            None,
                        )
                    }
                    cpal::SampleFormat::I32 => {
                        let f = fifo.clone();
                        device.build_input_stream(
                            &config,
                            move |d: &[i32], _: &_| {
                                let v: Vec<f32> = d.iter().map(|s| *s as f32 / 2_147_483_648.0).collect();
                                conv.push_f32(&v, &f)
                            },
                            on_err,
                            None,
                        )
                    }
                    other => return Err(format!("unsupported sample format {other:?}")),
                }
                .map_err(|e| e.to_string())?;
                stream.play().map_err(|e| e.to_string())?;
                Ok((stream, format!("{name} ({} Hz, {} ch)", config.sample_rate.0, config.channels)))
            })();
            match opened {
                Ok((stream, desc)) => {
                    let _ = tx.send(Ok(desc));
                    while !stop.load(Ordering::Relaxed) {
                        std::thread::sleep(Duration::from_millis(50));
                    }
                    drop(stream);
                }
                Err(e) => {
                    let _ = tx.send(Err(e));
                }
            }
        })
        .map_err(|e| e.to_string())?;
    match rx.recv_timeout(Duration::from_secs(5)) {
        Ok(Ok(desc)) => Ok(SourceHandle { label: format!("{label}: {desc}"), thread }),
        Ok(Err(e)) => Err(e),
        Err(_) => Err(format!("{label}: the audio device did not open in time")),
    }
}

fn cpal_mic(device: Option<String>, fifo: Fifo, stop: Arc<AtomicBool>) -> Result<SourceHandle, String> {
    cpal_thread(
        "microphone".into(),
        move || {
            use cpal::traits::{DeviceTrait, HostTrait};
            let host = cpal::default_host();
            let dev = match device {
                Some(name) => host
                    .input_devices()
                    .map_err(|e| e.to_string())?
                    .find(|d| d.name().map(|n| n == name).unwrap_or(false))
                    .or_else(|| host.default_input_device()),
                None => host.default_input_device(),
            }
            .ok_or("no microphone found")?;
            let cfg = dev.default_input_config().map_err(|e| e.to_string())?;
            Ok((dev, cfg))
        },
        fifo,
        stop,
    )
}

#[cfg(windows)]
fn cpal_loopback(fifo: Fifo, stop: Arc<AtomicBool>) -> Result<SourceHandle, String> {
    cpal_thread(
        "system audio".into(),
        move || {
            use cpal::traits::{DeviceTrait, HostTrait};
            let host = cpal::default_host();
            let dev = host.default_output_device().ok_or("no speakers / headphones found")?;
            // WASAPI: an input stream built on an output device records what it plays (loopback).
            let cfg = dev.default_output_config().map_err(|e| e.to_string())?;
            Ok((dev, cfg))
        },
        fifo,
        stop,
    )
}

// --------------------------------------------------------------------------------- Linux pulse
#[cfg(target_os = "linux")]
fn pulse_thread(label: &str, device: Option<String>, fifo: Fifo, stop: Arc<AtomicBool>) -> Result<SourceHandle, String> {
    use super::pulse::Simple;
    const RATE: u32 = 48_000;
    const CH: u8 = 2;
    let stream_name = if label == "system audio" { "Meeting audio (what you hear)" } else { "Meeting audio (microphone)" };
    let mut s = Simple::record(device.as_deref(), stream_name, RATE, CH)?;
    let desc = format!("{label}: {} ({} Hz, {} ch)", device.as_deref().unwrap_or("default"), s.rate, s.channels);
    let thread = std::thread::Builder::new()
        .name(format!("lumi-src-{label}"))
        .spawn(move || {
            let mut conv = Converter::new(RATE, CH as usize);
            let mut buf = vec![0i16; (RATE as usize / 20) * CH as usize]; // 50 ms
            while !stop.load(Ordering::Relaxed) {
                if let Err(e) = s.read(&mut buf) {
                    log::warn!("audio read failed: {e}");
                    std::thread::sleep(Duration::from_millis(200));
                    continue;
                }
                conv.push_i16(&buf, &fifo);
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(SourceHandle { label: desc, thread })
}

/// The error a system-audio source returns when macOS's "Screen & System Audio Recording"
/// permission is missing.
pub const SCREEN_PERMISSION_ERROR: &str = "screen-recording-permission";

#[cfg(target_os = "macos")]
fn macos_13_or_later() -> bool {
    std::process::Command::new("/usr/bin/sw_vers")
        .arg("-productVersion")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|v| v.trim().split('.').next().and_then(|m| m.parse::<u32>().ok()))
        .map(|major| major >= 13)
        .unwrap_or(true)
}

/// Start the microphone source.
pub fn start_mic(device: Option<String>, fifo: Fifo, stop: Arc<AtomicBool>) -> Result<SourceHandle, String> {
    #[cfg(target_os = "linux")]
    {
        if super::pulse::available() {
            return pulse_thread("microphone", device, fifo, stop);
        }
    }
    cpal_mic(device, fifo, stop)
}

/// Start the system audio ("what I hear") source.
pub fn start_system(fifo: Fifo, stop: Arc<AtomicBool>) -> Result<SourceHandle, String> {
    #[cfg(target_os = "linux")]
    {
        if !super::pulse::available() {
            return Err("system audio needs PulseAudio or PipeWire".into());
        }
        pulse_thread("system audio", Some("@DEFAULT_MONITOR@".into()), fifo, stop)
    }
    #[cfg(windows)]
    {
        cpal_loopback(fifo, stop)
    }
    #[cfg(target_os = "macos")]
    {
        if !macos_13_or_later() {
            let _ = (fifo, stop);
            return Err("capturing what you hear needs macOS 13 or later; Lumi listens through the microphone".into());
        }
        super::sck::start(fifo, stop)
    }
    #[cfg(not(any(target_os = "linux", windows, target_os = "macos")))]
    {
        let _ = (fifo, stop);
        Err("system audio is not supported on this platform".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fifo_is_bounded() {
        let f = new_fifo();
        push(&f, &vec![0.1; FIFO_MAX + 500]);
        assert_eq!(f.lock().unwrap().len(), FIFO_MAX);
    }

    #[test]
    fn converter_makes_16k_mono() {
        let f = new_fifo();
        let mut c = Converter::new(48_000, 2);
        // 1 s of stereo silence in 10 ms chunks
        for _ in 0..100 {
            c.push_i16(&[0i16; 960], &f);
        }
        let n = f.lock().unwrap().len() as i64;
        assert!((n - 16_000).abs() < 40, "{n}");
    }
}
