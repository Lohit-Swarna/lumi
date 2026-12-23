// EXPERIMENTAL "Speak into the call" hook (MAIN world, document_start, meet.google.com only).
//
// This file is only registered (chrome.scripting.registerContentScripts) while the user has enabled
// "Speak into the call" in the options. When the option is off the script is unregistered and never
// injected, so Meet's getUserMedia is left completely untouched.
//
// When active, it wraps navigator.mediaDevices.getUserMedia so the audio track Meet sends to the call is
// a mix of the real microphone and an AudioContext node where the assistant's speech (TTS WAV from the
// user's backend) is played. Everyone in the call then hears the assistant. Meet must be loaded (or
// reloaded) after enabling the option, because Meet grabs the microphone when the page starts.

import { PAGE_CHANNEL, type PageBridgeMessage } from "../shared/messages";

declare global {
  interface Window {
    __meetmindHook?: { wrapped: number };
  }
}

(() => {
  if (window.__meetmindHook) return;
  const md = navigator.mediaDevices;
  if (!md || typeof md.getUserMedia !== "function") return;

  const state = { wrapped: 0 };
  window.__meetmindHook = state;
  const original = md.getUserMedia.bind(md);
  let ctx: AudioContext | null = null;
  let inject: GainNode | null = null;

  function ensureCtx(): { ctx: AudioContext; inject: GainNode } {
    if (!ctx || !inject) {
      ctx = new AudioContext();
      inject = ctx.createGain();
      inject.gain.value = 1;
    }
    return { ctx, inject };
  }

  // Autoplay policy: the context may start suspended until the user interacts with the page.
  const resume = () => {
    if (ctx && ctx.state === "suspended") void ctx.resume().catch(() => undefined);
  };
  for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, resume, { capture: true, passive: true });

  function announce(): void {
    const msg: PageBridgeMessage = { channel: PAGE_CHANNEL, from: "main", kind: "hook", active: true, wrapped: state.wrapped };
    window.postMessage(msg, location.origin);
  }

  function mixTrack(real: MediaStreamTrack): MediaStreamTrack {
    const { ctx, inject } = ensureCtx();
    resume();
    const dest = ctx.createMediaStreamDestination();
    const mic = ctx.createMediaStreamSource(new MediaStream([real]));
    mic.connect(dest);
    inject.connect(dest);
    const mixed = dest.stream.getAudioTracks()[0];

    // Keep the mixed track looking like the device track to Meet's device UI.
    try {
      Object.defineProperty(mixed, "label", { get: () => real.label });
      mixed.getSettings = () => ({ ...real.getSettings() });
      mixed.getCapabilities = () => real.getCapabilities();
      mixed.getConstraints = () => real.getConstraints();
      mixed.applyConstraints = (c?: MediaTrackConstraints) => real.applyConstraints(c);
    } catch {
      /* non-configurable in some engines: harmless */
    }
    const stopMixed = mixed.stop.bind(mixed);
    mixed.stop = () => {
      stopMixed();
      real.stop();
      try {
        mic.disconnect();
        inject.disconnect(dest);
      } catch {
        /* already disconnected */
      }
    };
    real.addEventListener("ended", () => stopMixed());
    return mixed;
  }

  md.getUserMedia = async function getUserMedia(constraints?: MediaStreamConstraints): Promise<MediaStream> {
    const stream = await original(constraints);
    const audio = stream.getAudioTracks();
    if (!constraints?.audio || audio.length === 0) return stream;
    try {
      const mixed = mixTrack(audio[0]);
      state.wrapped++;
      announce();
      return new MediaStream([mixed, ...stream.getVideoTracks()]);
    } catch {
      return stream; // never break the user's microphone
    }
  };

  async function speak(b64: string): Promise<void> {
    const { ctx, inject } = ensureCtx();
    if (ctx.state === "suspended") await ctx.resume().catch(() => undefined);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const buffer = await ctx.decodeAudioData(bytes.buffer);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(inject);
    src.start();
  }

  window.addEventListener("message", (ev: MessageEvent) => {
    if (ev.source !== window) return;
    const data = ev.data as PageBridgeMessage | undefined;
    if (!data || data.channel !== PAGE_CHANNEL || data.from !== "isolated") return;
    if (data.kind === "hello") announce();
    else if (data.kind === "speak" && typeof data.wavB64 === "string") void speak(data.wavB64).catch(() => undefined);
  });
})();
