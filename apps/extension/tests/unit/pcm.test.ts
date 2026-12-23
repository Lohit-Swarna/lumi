import { describe, expect, it } from "vitest";
import { Downsampler, FRAME_SAMPLES, FrameAccumulator, floatToInt16, floatToPcm16Le, int16ToLeBytes, mixToMono, rms, base64ToArrayBuffer } from "../../src/audio/pcm";

function sine(rate: number, freq: number, seconds: number, amp = 0.5): Float32Array {
  const n = Math.round(rate * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}

function inChunks(ds: Downsampler, input: Float32Array, chunk: number): Float32Array {
  const parts: Float32Array[] = [];
  for (let i = 0; i < input.length; i += chunk) parts.push(ds.process(input.subarray(i, i + chunk)));
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

describe("Downsampler", () => {
  it("48 kHz -> 16 kHz keeps duration and level of a 440 Hz sine", () => {
    const input = sine(48_000, 440, 1, 0.5);
    const out = new Downsampler(48_000, 16_000).process(input);
    expect(out.length).toBe(16_000);
    // RMS of a sine is amp / sqrt(2); a 3-sample box filter barely attenuates 440 Hz
    expect(rms(out)).toBeGreaterThan(0.5 / Math.SQRT2 * 0.97);
    expect(rms(out)).toBeLessThan(0.5 / Math.SQRT2 * 1.01);
  });

  it("44.1 kHz -> 16 kHz produces the right number of samples across 128-sample render quanta", () => {
    const input = sine(44_100, 300, 2, 0.8);
    const out = inChunks(new Downsampler(44_100, 16_000), input, 128);
    expect(Math.abs(out.length - 32_000)).toBeLessThanOrEqual(1);
    expect(rms(out)).toBeCloseTo(0.8 / Math.SQRT2, 1);
  });

  it("chunking does not change the output", () => {
    const input = sine(48_000, 1000, 0.25, 0.3);
    const whole = new Downsampler(48_000).process(input);
    const chunked = inChunks(new Downsampler(48_000), input, 37);
    expect(chunked.length).toBe(whole.length);
    for (let i = 0; i < whole.length; i++) expect(chunked[i]).toBeCloseTo(whole[i], 6);
  });

  it("attenuates content above the new Nyquist frequency", () => {
    const out = new Downsampler(48_000).process(sine(48_000, 15_000, 0.5, 0.5));
    expect(rms(out)).toBeLessThan(0.5 / Math.SQRT2 * 0.5);
  });

  it("passes through when rates match and refuses to upsample", () => {
    const x = new Float32Array([0.1, 0.2]);
    expect(Array.from(new Downsampler(16_000).process(x))).toEqual([0.1, 0.2].map((v) => Math.fround(v)));
    expect(() => new Downsampler(8000, 16000)).toThrow();
  });
});

describe("PCM16 conversion", () => {
  it("clips and scales to signed 16-bit", () => {
    expect(Array.from(floatToInt16(new Float32Array([0, 1, -1, 2, -2, 0.5, -0.5])))).toEqual([0, 32767, -32768, 32767, -32768, 16384, -16384]);
  });

  it("writes little-endian bytes", () => {
    const bytes = new Uint8Array(int16ToLeBytes(new Int16Array([0x1234, -2])));
    expect(Array.from(bytes)).toEqual([0x34, 0x12, 0xfe, 0xff]);
  });

  it("a 250 ms frame at 16 kHz is 8000 bytes", () => {
    const frame = floatToPcm16Le(new Float32Array(FRAME_SAMPLES));
    expect(frame.byteLength).toBe(8000);
  });

  it("sine -> 16 kHz PCM16 keeps level", () => {
    const pcm = new Int16Array(floatToPcm16Le(new Downsampler(48_000).process(sine(48_000, 440, 1, 0.5))));
    expect(pcm.length).toBe(16_000);
    const level = rms(Array.from(pcm, (v) => v / 32768));
    expect(level).toBeGreaterThan(0.34);
    expect(level).toBeLessThan(0.36);
  });
});

describe("FrameAccumulator and helpers", () => {
  it("emits fixed 4000-sample frames and flushes the remainder", () => {
    const acc = new FrameAccumulator();
    const frames: number[] = [];
    for (let i = 0; i < 100; i++) acc.push(new Float32Array(128), (f) => frames.push(f.length));
    expect(frames).toEqual([4000, 4000, 4000]); // 12800 samples
    acc.flush((f) => frames.push(f.length));
    expect(frames).toEqual([4000, 4000, 4000, 800]);
  });

  it("emitted frames are independent copies", () => {
    const acc = new FrameAccumulator(2);
    const out: Float32Array[] = [];
    acc.push(new Float32Array([1, 2, 3, 4]), (f) => out.push(f));
    expect(out.map((f) => Array.from(f))).toEqual([[1, 2], [3, 4]]);
  });

  it("mixes channels to mono", () => {
    expect(Array.from(mixToMono([new Float32Array([1, 0]), new Float32Array([0, 1])]))).toEqual([0.5, 0.5]);
  });

  it("decodes base64", () => {
    expect(Array.from(new Uint8Array(base64ToArrayBuffer(btoa("RIFF"))))).toEqual([82, 73, 70, 70]);
  });
});
