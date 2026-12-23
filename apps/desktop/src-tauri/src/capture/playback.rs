//! Plays Lumi's spoken answers (`speak` command, WAV in base64) on the default output device.
//! While it plays, the system-audio source is ducked so Lumi does not transcribe itself.

use super::resample::{downmix, i16_to_f32, Resampler};
use super::Meters;
use base64::Engine;
use std::sync::atomic::Ordering;
use std::sync::Arc;

#[derive(Debug, PartialEq)]
pub struct Wav {
    pub rate: u32,
    pub channels: u16,
    pub samples: Vec<i16>,
}

/// Decode a PCM16 RIFF/WAVE file.
pub fn decode_wav(b: &[u8]) -> Result<Wav, String> {
    if b.len() < 12 || &b[0..4] != b"RIFF" || &b[8..12] != b"WAVE" {
        return Err("not a WAV file".into());
    }
    let mut i = 12;
    let (mut rate, mut channels, mut bits, mut fmt_tag) = (0u32, 0u16, 0u16, 0u16);
    while i + 8 <= b.len() {
        let id = &b[i..i + 4];
        let len = u32::from_le_bytes([b[i + 4], b[i + 5], b[i + 6], b[i + 7]]) as usize;
        let body = i + 8;
        let end = (body + len).min(b.len());
        if id == b"fmt " && len >= 16 {
            fmt_tag = u16::from_le_bytes([b[body], b[body + 1]]);
            channels = u16::from_le_bytes([b[body + 2], b[body + 3]]);
            rate = u32::from_le_bytes([b[body + 4], b[body + 5], b[body + 6], b[body + 7]]);
            bits = u16::from_le_bytes([b[body + 14], b[body + 15]]);
        } else if id == b"data" {
            if fmt_tag != 1 && fmt_tag != 0xFFFE || bits != 16 || channels == 0 || rate == 0 {
                return Err(format!("unsupported WAV format (tag {fmt_tag}, {bits} bit)"));
            }
            let samples = b[body..end].chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]])).collect();
            return Ok(Wav { rate, channels, samples });
        }
        i = body + len + (len & 1);
    }
    Err("WAV file without data".into())
}

/// Mono f32 at `rate` from a WAV.
pub fn to_mono(w: &Wav, rate: u32) -> Vec<f32> {
    let f: Vec<f32> = w.samples.iter().map(|s| i16_to_f32(*s)).collect();
    let mut mono = Vec::new();
    downmix(&f, w.channels as usize, &mut mono);
    let mut out = Vec::new();
    let mut r = Resampler::new(w.rate, rate);
    r.process(&mono, &mut out);
    // flush the kernel tail
    r.process(&vec![0.0; (w.rate / 50) as usize], &mut out);
    out
}

/// Play in the background. Returns once playback has started (or failed to).
pub fn play_b64(wav_b64: &str, meters: Option<Arc<Meters>>) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(wav_b64.trim()).map_err(|e| e.to_string())?;
    let wav = decode_wav(&bytes)?;
    std::thread::Builder::new()
        .name("lumi-voice".into())
        .spawn(move || {
            if let Some(m) = &meters {
                m.playing.store(true, Ordering::Relaxed);
            }
            if let Err(e) = play_blocking(&wav) {
                log::warn!("could not play Lumi's voice: {e}");
            }
            if let Some(m) = &meters {
                // let the room echo die out before un-ducking
                std::thread::sleep(std::time::Duration::from_millis(300));
                m.playing.store(false, Ordering::Relaxed);
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn play_blocking(w: &Wav) -> Result<(), String> {
    if super::pulse::available() {
        let mono = to_mono(w, 48_000);
        let pcm: Vec<i16> = mono.iter().map(|s| super::resample::f32_to_i16(*s)).collect();
        let mut s = super::pulse::Simple::playback("Lumi's voice", 48_000, 1)?;
        for chunk in pcm.chunks(4_800) {
            s.write(chunk)?;
        }
        s.drain();
        return Ok(());
    }
    play_cpal(w)
}

#[cfg(not(target_os = "linux"))]
fn play_blocking(w: &Wav) -> Result<(), String> {
    play_cpal(w)
}

fn play_cpal(w: &Wav) -> Result<(), String> {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    let host = cpal::default_host();
    let dev = host.default_output_device().ok_or("no output device")?;
    let sup = dev.default_output_config().map_err(|e| e.to_string())?;
    let cfg: cpal::StreamConfig = sup.clone().into();
    let ch = cfg.channels as usize;
    let mono = to_mono(w, cfg.sample_rate.0);
    let total = mono.len();
    let data = Arc::new(mono);
    let pos = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let (d2, p2) = (data.clone(), pos.clone());
    let next = move || -> f32 {
        let i = p2.fetch_add(1, Ordering::Relaxed);
        d2.get(i).copied().unwrap_or(0.0)
    };
    let err = |e: cpal::StreamError| log::warn!("voice output: {e}");
    let stream = match sup.sample_format() {
        cpal::SampleFormat::F32 => dev.build_output_stream(
            &cfg,
            move |out: &mut [f32], _: &_| {
                for frame in out.chunks_mut(ch) {
                    let v = next();
                    frame.iter_mut().for_each(|s| *s = v);
                }
            },
            err,
            None,
        ),
        cpal::SampleFormat::I16 => dev.build_output_stream(
            &cfg,
            move |out: &mut [i16], _: &_| {
                for frame in out.chunks_mut(ch) {
                    let v = super::resample::f32_to_i16(next());
                    frame.iter_mut().for_each(|s| *s = v);
                }
            },
            err,
            None,
        ),
        other => return Err(format!("unsupported output format {other:?}")),
    }
    .map_err(|e| e.to_string())?;
    stream.play().map_err(|e| e.to_string())?;
    let secs = total as f64 / cfg.sample_rate.0 as f64;
    std::thread::sleep(std::time::Duration::from_secs_f64(secs + 0.2));
    drop(stream);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn wav_bytes(rate: u32, ch: u16, samples: &[i16]) -> Vec<u8> {
        let mut v = Vec::new();
        let data_len = (samples.len() * 2) as u32;
        v.extend_from_slice(b"RIFF");
        v.extend_from_slice(&(36 + data_len).to_le_bytes());
        v.extend_from_slice(b"WAVEfmt ");
        v.extend_from_slice(&16u32.to_le_bytes());
        v.extend_from_slice(&1u16.to_le_bytes());
        v.extend_from_slice(&ch.to_le_bytes());
        v.extend_from_slice(&rate.to_le_bytes());
        v.extend_from_slice(&(rate * ch as u32 * 2).to_le_bytes());
        v.extend_from_slice(&(ch * 2).to_le_bytes());
        v.extend_from_slice(&16u16.to_le_bytes());
        v.extend_from_slice(b"data");
        v.extend_from_slice(&data_len.to_le_bytes());
        for s in samples {
            v.extend_from_slice(&s.to_le_bytes());
        }
        v
    }

    #[test]
    fn decodes_pcm16_wav() {
        let w = decode_wav(&wav_bytes(22_050, 1, &[1, -2, 3])).unwrap();
        assert_eq!(w, Wav { rate: 22_050, channels: 1, samples: vec![1, -2, 3] });
        assert!(decode_wav(b"nope").is_err());
        let mono = to_mono(&decode_wav(&wav_bytes(16_000, 2, &[1000; 3200])).unwrap(), 48_000);
        assert!((mono.len() as i64 - 4800).abs() < 1200, "{}", mono.len());
    }
}
