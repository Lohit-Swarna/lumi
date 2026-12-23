//! Streaming sample-rate conversion (windowed-sinc interpolation) and small PCM helpers.
//!
//! For downsampling the kernel is stretched so it also low-pass filters below the new Nyquist
//! frequency (no aliasing of 8-24 kHz content into the 16 kHz speech stream).

use std::collections::VecDeque;

/// Half width of the kernel in output-rate samples.
const HALF_TAPS: f64 = 12.0;

pub struct Resampler {
    in_rate: f64,
    out_rate: f64,
    /// input step per output sample
    step: f64,
    /// cutoff relative to the input rate's Nyquist (<= 1)
    cutoff: f64,
    /// kernel half width in input samples
    half: f64,
    buf: VecDeque<f32>,
    /// absolute input index of buf[0]
    base: u64,
    /// position (absolute input index, fractional) of the next output sample
    pos: f64,
}

fn sinc(x: f64) -> f64 {
    if x.abs() < 1e-9 {
        1.0
    } else {
        let p = std::f64::consts::PI * x;
        p.sin() / p
    }
}

/// Blackman window on [-1, 1].
fn window(x: f64) -> f64 {
    if x.abs() >= 1.0 {
        return 0.0;
    }
    let t = (x + 1.0) / 2.0; // 0..1
    0.42 - 0.5 * (2.0 * std::f64::consts::PI * t).cos() + 0.08 * (4.0 * std::f64::consts::PI * t).cos()
}

impl Resampler {
    pub fn new(in_rate: u32, out_rate: u32) -> Self {
        let in_rate = in_rate.max(1) as f64;
        let out_rate = out_rate.max(1) as f64;
        // a little below Nyquist so the transition band fits
        let cutoff = (out_rate / in_rate).min(1.0) * 0.92;
        let half = HALF_TAPS / cutoff.min(1.0);
        Self { in_rate, out_rate, step: in_rate / out_rate, cutoff, half, buf: VecDeque::new(), base: 0, pos: 0.0 }
    }

    pub fn ratio(&self) -> f64 {
        self.out_rate / self.in_rate
    }

    /// Feed mono input, append resampled output to `out`.
    pub fn process(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if (self.in_rate - self.out_rate).abs() < 0.5 {
            out.extend_from_slice(input);
            return;
        }
        self.buf.extend(input.iter().copied());
        let end = self.base + self.buf.len() as u64; // exclusive
        let half = self.half;
        loop {
            let center = self.pos;
            // need samples up to floor(center + half)
            if (center + half).floor() as u64 >= end {
                break;
            }
            let lo = (center - half).ceil().max(0.0) as u64;
            let hi = (center + half).floor() as u64;
            let mut acc = 0.0f64;
            let mut norm = 0.0f64;
            for i in lo.max(self.base)..=hi {
                let d = center - i as f64;
                let w = self.cutoff * sinc(self.cutoff * d) * window(d / half);
                acc += w * self.buf[(i - self.base) as usize] as f64;
                norm += w;
            }
            // normalise the DC gain (exact unity for constant input)
            out.push(if norm.abs() > 1e-9 { (acc / norm) as f32 } else { 0.0 });
            self.pos += self.step;
        }
        // drop samples no longer needed
        let keep_from = (self.pos - half).floor().max(0.0) as u64;
        while self.base < keep_from && !self.buf.is_empty() {
            self.buf.pop_front();
            self.base += 1;
        }
    }
}

/// Average interleaved channels to mono.
pub fn downmix(interleaved: &[f32], channels: usize, out: &mut Vec<f32>) {
    let ch = channels.max(1);
    if ch == 1 {
        out.extend_from_slice(interleaved);
        return;
    }
    for frame in interleaved.chunks_exact(ch) {
        out.push(frame.iter().sum::<f32>() / ch as f32);
    }
}

pub fn i16_to_f32(s: i16) -> f32 {
    s as f32 / 32768.0
}

pub fn f32_to_i16(s: f32) -> i16 {
    (s.clamp(-1.0, 1.0) * 32767.0).round() as i16
}

/// Mono f32 to little-endian signed 16-bit PCM bytes.
pub fn to_pcm16le(samples: &[f32]) -> Vec<u8> {
    let mut v = Vec::with_capacity(samples.len() * 2);
    for s in samples {
        v.extend_from_slice(&f32_to_i16(*s).to_le_bytes());
    }
    v
}

pub fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|x| x * x).sum::<f32>() / samples.len() as f32).sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(freq: f64, rate: u32, secs: f64, amp: f32) -> Vec<f32> {
        let n = (rate as f64 * secs) as usize;
        (0..n).map(|i| amp * (2.0 * std::f64::consts::PI * freq * i as f64 / rate as f64).sin() as f32).collect()
    }

    fn resample_all(input: &[f32], from: u32, to: u32, chunk: usize) -> Vec<f32> {
        let mut r = Resampler::new(from, to);
        let mut out = Vec::new();
        for c in input.chunks(chunk) {
            r.process(c, &mut out);
        }
        out
    }

    /// Frequency estimate from zero crossings.
    fn freq(samples: &[f32], rate: u32) -> f64 {
        let crossings = samples.windows(2).filter(|w| (w[0] < 0.0) != (w[1] < 0.0)).count();
        crossings as f64 / 2.0 / (samples.len() as f64 / rate as f64)
    }

    #[test]
    fn length_follows_the_ratio() {
        for (from, to) in [(48_000, 16_000), (44_100, 16_000), (22_050, 16_000), (8_000, 16_000), (16_000, 16_000)] {
            let input = tone(440.0, from, 2.0, 0.5);
            let out = resample_all(&input, from, to, 480);
            let expected = 2.0 * to as f64;
            let err = (out.len() as f64 - expected).abs();
            // the kernel delays the end by its half width (< 30 output samples)
            assert!(err <= 40.0, "{from}->{to}: {} samples, expected ~{expected}", out.len());
        }
    }

    #[test]
    fn keeps_speech_band_tones() {
        for from in [48_000u32, 44_100] {
            let input = tone(1000.0, from, 1.0, 0.5);
            let out = resample_all(&input, from, 16_000, 333);
            let body = &out[200..out.len() - 200];
            let f = freq(body, 16_000);
            assert!((f - 1000.0).abs() < 5.0, "{from}: {f} Hz");
            let level = rms(body);
            assert!((level - 0.5 / 2f32.sqrt()).abs() < 0.01, "{from}: rms {level}");
        }
    }

    #[test]
    fn removes_content_above_the_new_nyquist() {
        // 12 kHz would alias to 4 kHz at 16 kHz without filtering
        let input = tone(12_000.0, 48_000, 1.0, 0.8);
        let out = resample_all(&input, 48_000, 16_000, 480);
        let body = &out[200..out.len() - 200];
        assert!(rms(body) < 0.01, "alias leaks: rms {}", rms(body));
    }

    #[test]
    fn constant_input_has_unity_gain_and_chunking_does_not_matter() {
        let input = vec![0.25f32; 48_000];
        let a = resample_all(&input, 48_000, 16_000, 7);
        let b = resample_all(&input, 48_000, 16_000, 4096);
        assert_eq!(a.len(), b.len());
        for (x, y) in a.iter().zip(&b).skip(50) {
            assert!((x - 0.25).abs() < 1e-4);
            assert!((x - y).abs() < 1e-6);
        }
    }

    #[test]
    fn pcm_helpers() {
        let mut m = Vec::new();
        downmix(&[1.0, 0.0, 0.5, 0.5], 2, &mut m);
        assert_eq!(m, vec![0.5, 0.5]);
        assert_eq!(f32_to_i16(1.5), 32767);
        assert_eq!(f32_to_i16(-1.0), -32767);
        assert_eq!(to_pcm16le(&[0.5]), (16384i16).to_le_bytes().to_vec());
        assert!((i16_to_f32(-32768) + 1.0).abs() < 1e-6);
    }
}
