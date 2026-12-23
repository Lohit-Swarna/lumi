// PCM helpers shared by the AudioWorklet and unit tests: streaming downsampler to 16 kHz mono,
// float -> signed 16-bit little-endian conversion, and a fixed-size frame accumulator.

export const TARGET_RATE = 16_000;
/** 250 ms at 16 kHz. */
export const FRAME_SAMPLES = 4_000;

/**
 * Streaming downsampler. Each output sample is the mean of the input samples that fall in its
 * interval (a box filter: cheap anti-aliasing that is adequate for speech recognition).
 * Keeps fractional position and partial sums across calls, so chunk boundaries do not matter.
 */
export class Downsampler {
  private readonly ratio: number;
  private pos = 0; // input samples consumed into the current output sample (fractional)
  private acc = 0;
  private weight = 0;

  constructor(
    readonly inRate: number,
    readonly outRate: number = TARGET_RATE,
  ) {
    if (!(inRate > 0) || !(outRate > 0)) throw new Error("sample rates must be positive");
    if (outRate > inRate) throw new Error("Downsampler cannot upsample");
    this.ratio = inRate / outRate;
  }

  process(input: Float32Array): Float32Array {
    if (this.ratio === 1) return input.slice();
    const out = new Float32Array(Math.ceil((input.length + this.pos) / this.ratio) + 1);
    let n = 0;
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      const room = this.ratio - this.pos; // how much of this sample the current output still needs
      if (room > 1) {
        this.acc += x;
        this.weight += 1;
        this.pos += 1;
      } else {
        // finish the current output sample with a fraction of this input sample
        this.acc += x * room;
        this.weight += room;
        out[n++] = this.acc / this.weight;
        const rest = 1 - room;
        this.acc = x * rest;
        this.weight = rest;
        this.pos = rest;
      }
    }
    return out.subarray(0, n);
  }
}

/** Float [-1, 1] -> Int16 with clipping. */
export function floatToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/** Int16 samples -> little-endian bytes regardless of platform endianness. */
export function int16ToLeBytes(samples: Int16Array): ArrayBuffer {
  const buf = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < samples.length; i++) view.setInt16(i * 2, samples[i], true);
  return buf;
}

export function floatToPcm16Le(input: Float32Array): ArrayBuffer {
  return int16ToLeBytes(floatToInt16(input));
}

/** Mix N channels to mono by averaging. */
export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0];
  const len = channels[0].length;
  const out = new Float32Array(len);
  for (const ch of channels) for (let i = 0; i < len; i++) out[i] += ch[i];
  for (let i = 0; i < len; i++) out[i] /= channels.length;
  return out;
}

/** Collects samples and emits fixed-size frames. */
export class FrameAccumulator {
  private buf: Float32Array;
  private fill = 0;

  constructor(readonly frameSamples: number = FRAME_SAMPLES) {
    this.buf = new Float32Array(frameSamples);
  }

  push(samples: Float32Array, emit: (frame: Float32Array) => void): void {
    let i = 0;
    while (i < samples.length) {
      const take = Math.min(this.frameSamples - this.fill, samples.length - i);
      this.buf.set(samples.subarray(i, i + take), this.fill);
      this.fill += take;
      i += take;
      if (this.fill === this.frameSamples) {
        emit(this.buf);
        this.buf = new Float32Array(this.frameSamples);
        this.fill = 0;
      }
    }
  }

  /** Emit the partial frame, if any. */
  flush(emit: (frame: Float32Array) => void): void {
    if (this.fill > 0) emit(this.buf.slice(0, this.fill));
    this.buf = new Float32Array(this.frameSamples);
    this.fill = 0;
  }
}

export function rms(samples: ArrayLike<number>): number {
  if (!samples.length) return 0;
  let s = 0;
  for (let i = 0; i < samples.length; i++) s += samples[i] * samples[i];
  return Math.sqrt(s / samples.length);
}

/** Decode base64 into an ArrayBuffer (for `speak` WAV payloads). */
export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}
