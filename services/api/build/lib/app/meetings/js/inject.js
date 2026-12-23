/*
 * MeetMind AI - in-page bridge, injected before any meeting page script runs.
 *
 *  - Gives the meeting a synthetic microphone (and an avatar camera) that the assistant speaks into.
 *  - Taps the audio of remote participants from RTCPeerConnection and streams 16 kHz PCM to the
 *    automation side through the exposed binding window.__maAudio(base64).
 *  - Offers helpers for reading the meeting chat.
 *
 * Nothing here talks to any server; audio only goes to the local automation process.
 */
(() => {
  if (window.__ma) return;
  const BOT_NAME = (window.__maConfig && window.__maConfig.botName) || "Assistant";
  const CAPTURE_RATE = 16000;
  const state = {
    remoteTracks: 0, captureRunning: false, speaking: false, chunksSent: 0, errors: [],
    seenTracks: new Set(),
  };

  // ------------------------------------------------------------------ output (our voice)
  let outCtx = null, micDest = null, micGain = null, currentSources = [];
  function ensureOut() {
    if (outCtx) return;
    outCtx = new AudioContext({ sampleRate: 48000 });
    micDest = outCtx.createMediaStreamDestination();
    micGain = outCtx.createGain();
    micGain.gain.value = 1.0;
    micGain.connect(micDest);
    // a near-silent constant source keeps the track "live" so meetings don't flag a dead mic
    const keep = outCtx.createConstantSource();
    const keepGain = outCtx.createGain();
    keepGain.gain.value = 0.00001;
    keep.connect(keepGain).connect(micDest);
    keep.start();
  }

  function b64ToBuffer(b64) {
    const bin = atob(b64);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return buf.buffer;
  }

  async function play(b64wav) {
    ensureOut();
    if (outCtx.state !== "running") await outCtx.resume();
    const audio = await outCtx.decodeAudioData(b64ToBuffer(b64wav));
    const src = outCtx.createBufferSource();
    src.buffer = audio;
    src.connect(micGain);
    currentSources.push(src);
    state.speaking = true;
    return await new Promise((resolve) => {
      src.onended = () => {
        currentSources = currentSources.filter((s) => s !== src);
        state.speaking = currentSources.length > 0;
        resolve(audio.duration);
      };
      src.start();
    });
  }

  function stopSpeaking() {
    for (const s of currentSources) { try { s.stop(); } catch (e) {} }
    currentSources = [];
    state.speaking = false;
  }

  // avatar camera: a small canvas with the bot's name, a ring that pulses while speaking
  let avatarStream = null;
  function avatar() {
    if (avatarStream) return avatarStream;
    const c = document.createElement("canvas");
    c.width = 640; c.height = 360;
    const g = c.getContext("2d");
    let t = 0;
    function draw() {
      t += 1;
      const grad = g.createLinearGradient(0, 0, 640, 360);
      grad.addColorStop(0, "#1e1b4b"); grad.addColorStop(1, "#312e81");
      g.fillStyle = grad; g.fillRect(0, 0, 640, 360);
      const r = 70 + (state.speaking ? 10 * Math.abs(Math.sin(t / 3)) : 0);
      g.beginPath(); g.arc(320, 160, r + 12, 0, Math.PI * 2);
      g.fillStyle = state.speaking ? "rgba(129,140,248,0.45)" : "rgba(129,140,248,0.18)"; g.fill();
      g.beginPath(); g.arc(320, 160, 70, 0, Math.PI * 2); g.fillStyle = "#6366f1"; g.fill();
      g.fillStyle = "#fff"; g.font = "bold 64px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(BOT_NAME.slice(0, 1).toUpperCase(), 320, 164);
      g.font = "600 26px sans-serif"; g.fillText(BOT_NAME + " (AI assistant)", 320, 284);
      g.font = "500 16px sans-serif"; g.fillStyle = "rgba(255,255,255,0.75)"; g.fillText("MeetMind AI", 320, 318);
    }
    draw();
    setInterval(draw, 200);
    avatarStream = c.captureStream(5);
    return avatarStream;
  }

  const origGUM = navigator.mediaDevices && navigator.mediaDevices.getUserMedia
    ? navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices) : null;

  async function fakeGetUserMedia(constraints) {
    const tracks = [];
    if (constraints && constraints.audio) {
      ensureOut();
      tracks.push(micDest.stream.getAudioTracks()[0].clone());
    }
    if (constraints && constraints.video) {
      tracks.push(avatar().getVideoTracks()[0].clone());
    }
    if (!tracks.length && origGUM) return origGUM(constraints);
    return new MediaStream(tracks);
  }

  if (navigator.mediaDevices) {
    navigator.mediaDevices.getUserMedia = fakeGetUserMedia;
    const origEnum = navigator.mediaDevices.enumerateDevices
      ? navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices) : null;
    navigator.mediaDevices.enumerateDevices = async () => {
      const fake = [
        { deviceId: "meetmind-mic", groupId: "meetmind", kind: "audioinput", label: "MeetMind AI Virtual Microphone" },
        { deviceId: "meetmind-cam", groupId: "meetmind", kind: "videoinput", label: "MeetMind AI Avatar Camera" },
        { deviceId: "meetmind-out", groupId: "meetmind", kind: "audiooutput", label: "MeetMind AI Virtual Speaker" },
      ].map((d) => ({ ...d, toJSON() { return d; } }));
      return fake;
    };
  }

  // ------------------------------------------------------------------ input (what others say)
  let capCtx = null, capBus = null, capNode = null;
  const sinks = [];

  function ensureCapture() {
    if (capCtx) return;
    capCtx = new AudioContext({ sampleRate: CAPTURE_RATE });
    capBus = capCtx.createGain();
    capNode = capCtx.createScriptProcessor(4096, 1, 1);
    capNode.onaudioprocess = (ev) => {
      const input = ev.inputBuffer.getChannelData(0);
      const pcm = new Int16Array(input.length);
      let peak = 0;
      for (let i = 0; i < input.length; i++) {
        const s = Math.max(-1, Math.min(1, input[i]));
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        peak = Math.max(peak, Math.abs(s));
      }
      if (typeof window.__maAudio !== "function") return;
      // always forward (silence included) so the automation side keeps a true clock
      const bytes = new Uint8Array(pcm.buffer);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      state.chunksSent++;
      window.__maAudio(btoa(bin), peak).catch(() => {});
    };
    const mute = capCtx.createGain();
    mute.gain.value = 0;
    capBus.connect(capNode);
    capNode.connect(mute).connect(capCtx.destination);
    state.captureRunning = true;
  }

  function tapTrack(track) {
    if (!track || track.kind !== "audio" || state.seenTracks.has(track.id)) return;
    state.seenTracks.add(track.id);
    state.remoteTracks++;
    try {
      ensureCapture();
      if (capCtx.state !== "running") capCtx.resume().catch(() => {});
      const stream = new MediaStream([track]);
      // Chrome only feeds remote WebRTC audio into WebAudio when a media element also consumes it.
      const el = new Audio();
      el.muted = true;
      el.srcObject = stream;
      el.play().catch(() => {});
      sinks.push(el);
      const src = capCtx.createMediaStreamSource(stream);
      src.connect(capBus);
      track.addEventListener("ended", () => { try { src.disconnect(); } catch (e) {} });
    } catch (e) {
      state.errors.push(String(e));
    }
  }

  const NativePC = window.RTCPeerConnection;
  if (NativePC) {
    class TappedPC extends NativePC {
      constructor(...args) {
        super(...args);
        this.addEventListener("track", (ev) => tapTrack(ev.track));
      }
    }
    window.RTCPeerConnection = TappedPC;
    if (window.webkitRTCPeerConnection) window.webkitRTCPeerConnection = TappedPC;
    window.__maOriginalRTCPeerConnection = NativePC; // used by the bundled mock meeting only
  }

  // ------------------------------------------------------------------ chat helpers
  function textOf(el) { return (el && (el.innerText || el.textContent) || "").trim(); }

  /**
   * Return chat messages not returned before.
   * sel = {message, sender, body, senderAttr}; sender lookup walks up from the message element.
   */
  function scanChat(sel) {
    const out = [];
    let nodes = [];
    try { nodes = document.querySelectorAll(sel.message); } catch (e) { return out; }
    nodes.forEach((node) => {
      if (node.getAttribute("data-ma-seen")) return;
      node.setAttribute("data-ma-seen", "1");
      let body = sel.body ? node.querySelector(sel.body) : null;
      let text = textOf(body || node);
      let sender = "";
      if (sel.senderAttr && node.getAttribute(sel.senderAttr)) sender = node.getAttribute(sel.senderAttr);
      let cur = node;
      for (let depth = 0; !sender && cur && depth < 6; depth++) {
        const s = sel.sender ? cur.querySelector(sel.sender) : null;
        if (s && textOf(s) && textOf(s) !== text) sender = textOf(s);
        cur = cur.parentElement;
      }
      if (sender && text.startsWith(sender)) text = text.slice(sender.length).trim();
      if (text) out.push({ sender: sender || "Participant", text });
    });
    return out;
  }

  function markChatSeen(selector) {
    try { document.querySelectorAll(selector).forEach((n) => n.setAttribute("data-ma-seen", "1")); } catch (e) {}
  }

  window.__ma = {
    play, stopSpeaking, scanChat, markChatSeen,
    state: () => ({
      remoteTracks: state.remoteTracks, captureRunning: state.captureRunning, speaking: state.speaking,
      chunksSent: state.chunksSent, errors: state.errors.slice(-5),
      outState: outCtx ? outCtx.state : "none", capState: capCtx ? capCtx.state : "none",
    }),
  };
})();
