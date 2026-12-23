// AudioWorkletProcessor: mono mix -> 16 kHz -> PCM16 LE frames of 250 ms, posted to the main thread.
// Bundled locally into dist/pcm-worklet.js (MV3 forbids remote code).

import { Downsampler, FrameAccumulator, FRAME_SAMPLES, floatToPcm16Le, mixToMono, rms, TARGET_RATE } from "./pcm";

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class PcmProcessor extends AudioWorkletProcessor {
  private down = new Downsampler(sampleRate, TARGET_RATE);
  private frames = new FrameAccumulator(FRAME_SAMPLES);
  private running = true;

  constructor() {
    super();
    this.port.onmessage = (ev: MessageEvent) => {
      if (ev.data === "stop") {
        this.frames.flush((f) => this.post(f));
        this.running = false;
      }
    };
  }

  private post(frame: Float32Array): void {
    const pcm = floatToPcm16Le(frame);
    this.port.postMessage({ pcm, level: rms(frame) }, [pcm]);
  }

  process(inputs: Float32Array[][]): boolean {
    if (!this.running) return false;
    const input = inputs[0];
    if (input && input.length) {
      const mono = mixToMono(input);
      const down = this.down.process(mono);
      this.frames.push(down, (f) => this.post(f));
    }
    return true;
  }
}

registerProcessor("meetmind-pcm", PcmProcessor);
