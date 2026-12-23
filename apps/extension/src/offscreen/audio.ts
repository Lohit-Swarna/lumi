// Audio pipeline of the offscreen document:
//   tab stream (chrome.tabCapture) --> speakers (tab capture mutes the tab; we route it back so the user
//                                  |    still hears the meeting)
//                                  +-> AudioWorklet: mono, 16 kHz, PCM16 LE, 250 ms frames --> onFrame
//   optional microphone ------------^  (not routed to the speakers, to avoid hearing yourself)

export interface AudioPipelineOptions {
  /** chrome.tabCapture stream id, or "synthetic" (test builds only). */
  streamId: string;
  includeMic: boolean;
  workletUrl: string;
  onFrame: (pcm: ArrayBuffer, level: number) => void;
  onMicError?: (message: string) => void;
  /** Test builds: allow a generated stream instead of a captured tab. */
  allowSynthetic?: boolean;
}

export class AudioPipeline {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private streams: MediaStream[] = [];
  private synthetic: OscillatorNode[] = [];
  micActive = false;

  constructor(private opts: AudioPipelineOptions) {}

  async start(): Promise<void> {
    const ctx = new AudioContext({ latencyHint: "interactive" });
    this.ctx = ctx;
    await ctx.audioWorklet.addModule(this.opts.workletUrl);
    const node = new AudioWorkletNode(ctx, "meetmind-pcm", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: "explicit",
      channelInterpretation: "speakers",
    });
    node.port.onmessage = (ev: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
      if (ev.data?.pcm) this.opts.onFrame(ev.data.pcm, ev.data.level);
    };
    // keep the worklet in the render graph without making it audible
    const sink = ctx.createGain();
    sink.gain.value = 0;
    node.connect(sink).connect(ctx.destination);
    this.node = node;

    let tab: MediaStream;
    if (this.opts.streamId === "synthetic" && this.opts.allowSynthetic) {
      tab = this.syntheticStream(ctx);
    } else {
      tab = await navigator.mediaDevices.getUserMedia({
        audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: this.opts.streamId } } as unknown as MediaTrackConstraints,
        video: false,
      });
    }
    this.streams.push(tab);
    const tabSrc = ctx.createMediaStreamSource(tab);
    tabSrc.connect(ctx.destination); // re-route: the user keeps hearing the meeting
    tabSrc.connect(node);

    if (this.opts.includeMic) await this.addMic();
    if (ctx.state === "suspended") await ctx.resume().catch(() => undefined);
  }

  private async addMic(): Promise<void> {
    if (!this.ctx || !this.node) return;
    try {
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      this.streams.push(mic);
      this.ctx.createMediaStreamSource(mic).connect(this.node);
      this.micActive = true;
    } catch (e) {
      const name = (e as DOMException)?.name ?? "";
      this.opts.onMicError?.(
        name === "NotAllowedError"
          ? "Microphone permission has not been granted to MeetMind. Open Settings > Include my microphone > Grant access."
          : `Microphone unavailable (${name || String(e)}). Continuing with meeting audio only.`,
      );
    }
  }

  /** A speech-like test signal (two tones with a slow amplitude envelope). Test builds only. */
  private syntheticStream(ctx: AudioContext): MediaStream {
    const dest = ctx.createMediaStreamDestination();
    const gain = ctx.createGain();
    gain.gain.value = 0.3;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 3;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.2;
    lfo.connect(lfoGain).connect(gain.gain);
    for (const f of [220, 440]) {
      const osc = ctx.createOscillator();
      osc.frequency.value = f;
      osc.connect(gain);
      osc.start();
      this.synthetic.push(osc);
    }
    lfo.start();
    this.synthetic.push(lfo);
    gain.connect(dest);
    return dest.stream;
  }

  async play(wav: ArrayBuffer): Promise<number> {
    const ctx = this.ctx ?? new AudioContext();
    if (!this.ctx) this.ctx = ctx;
    if (ctx.state === "suspended") await ctx.resume().catch(() => undefined);
    const buffer = await ctx.decodeAudioData(wav.slice(0));
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.start();
    return buffer.duration;
  }

  /** Stop capturing; flushes the last partial frame. Keeps the context for playback until close(). */
  stopCapture(): void {
    this.node?.port.postMessage("stop");
    for (const s of this.streams) s.getTracks().forEach((t) => t.stop());
    this.streams = [];
    for (const o of this.synthetic) {
      try {
        o.stop();
      } catch {
        /* already stopped */
      }
    }
    this.synthetic = [];
  }

  async close(): Promise<void> {
    this.stopCapture();
    this.node?.disconnect();
    this.node = null;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== "closed") await ctx.close().catch(() => undefined);
  }
}
