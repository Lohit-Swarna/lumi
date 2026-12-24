/*
 * Lumi - in-page bridge, injected before any meeting page script runs.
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
      g.font = "500 16px sans-serif"; g.fillStyle = "rgba(255,255,255,0.75)"; g.fillText("Lumi", 320, 318);
    }
    draw();
    setInterval(draw, 200);
    avatarStream = c.captureStream(5);
    return avatarStream;
  }

  const origGUM = navigator.mediaDevices && navigator.mediaDevices.getUserMedia
    ? navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices) : null;

  // Lumi's camera: Chromium's fake camera plays the orb clip (--use-file-for-fake-video-capture) when the
  // automation side set nativeVideo; otherwise (no clip) the canvas avatar above.
  const NATIVE_VIDEO = !!(window.__maConfig && window.__maConfig.nativeVideo);
  async function cameraTrack(video) {
    if (NATIVE_VIDEO && origGUM) {
      try {
        const v = typeof video === "object" ? { ...video } : {};
        delete v.deviceId; delete v.groupId; // our device ids are made up; the fake camera is the only one
        const s = await origGUM({ video: Object.keys(v).length ? v : true });
        const t = s.getVideoTracks()[0];
        if (t) { state.camera = "orb"; return t; }
      } catch (e) {
        state.errors.push("camera: " + e);
      }
    }
    state.camera = "canvas";
    return avatar().getVideoTracks()[0].clone();
  }

  async function fakeGetUserMedia(constraints) {
    const tracks = [];
    if (constraints && constraints.audio) {
      ensureOut();
      tracks.push(micDest.stream.getAudioTracks()[0].clone());
    }
    if (constraints && constraints.video) {
      tracks.push(await cameraTrack(constraints.video));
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
        { deviceId: "meetmind-mic", groupId: "meetmind", kind: "audioinput", label: "Lumi Virtual Microphone" },
        { deviceId: "meetmind-cam", groupId: "meetmind", kind: "videoinput", label: "Lumi Avatar Camera" },
        { deviceId: "meetmind-out", groupId: "meetmind", kind: "audiooutput", label: "Lumi Virtual Speaker" },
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

  // Web clients that decode audio themselves (Zoom's web client plays WebAssembly-decoded audio through
  // WebAudio, not through an RTCPeerConnection track) are tapped where their audio reaches the speakers.
  if (window.__maConfig && window.__maConfig.tapOutput && window.AudioNode) {
    const origConnect = AudioNode.prototype.connect;
    const taps = new WeakMap();
    AudioNode.prototype.connect = function (dest, ...rest) {
      const out = origConnect.call(this, dest, ...rest);
      try {
        if (dest instanceof AudioDestinationNode && this.context !== capCtx && this.context !== outCtx) {
          let tap = taps.get(this.context);
          if (!tap) {
            tap = this.context.createMediaStreamDestination();
            taps.set(this.context, tap);
            const tr = tap.stream.getAudioTracks()[0];
            if (tr) tapTrack(tr);
            state.outputTaps = (state.outputTaps || 0) + 1;
          }
          origConnect.call(this, tap);
        }
      } catch (e) { state.errors.push("tap: " + e); }
      return out;
    };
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

  // ------------------------------------------------------------------ call state helpers (v4)
  function each(sels, root) {
    const out = [];
    for (const sel of sels || []) {
      if (!sel) continue;
      try { (root || document).querySelectorAll(sel).forEach((n) => out.push(n)); } catch (e) {}
    }
    return out;
  }
  function visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const st = getComputedStyle(el);
    return st.visibility !== "hidden" && st.display !== "none" && st.opacity !== "0";
  }
  function matchesAny(el, sels) {
    for (const sel of sels || []) {
      if (!sel) continue;
      try { if (el.matches(sel) || el.querySelector(sel)) return true; } catch (e) {}
    }
    return false;
  }
  function cleanName(n) {
    n = (n || "").split("\n")[0].trim().replace(/\s+/g, " ");
    n = n.replace(/\s*\((you|guest|host|me|gast|invité|invitado)\)\s*$/i, "").trim();
    return n.slice(0, 120);
  }
  function nameOf(el, sels, attrs) {
    for (const sel of sels || []) {
      let n = null;
      try { n = el.matches(sel) ? el : el.querySelector(sel); } catch (e) {}
      if (n) {
        const t = cleanName(textOf(n));
        if (t) return t;
        for (const a of attrs || []) { const v = n.getAttribute(a); if (v && v.trim()) return cleanName(v); }
      }
    }
    for (const a of attrs || []) {
      const v = el.getAttribute(a);
      if (v && v.trim()) return cleanName(v);
      try {
        const d = el.querySelector("[" + a + "]");
        if (d && d.getAttribute(a).trim()) return cleanName(d.getAttribute(a));
      } catch (e) {}
    }
    return "";
  }
  function ignored(name, cfg) {
    const low = name.toLowerCase();
    return !name || (cfg.ignore_names || []).some((p) => low.includes(p.toLowerCase()));
  }

  /** Visible page text without the chat (so a chat message can't look like "the call has ended"). */
  function pageText(excludeSels) {
    let t = document.body ? document.body.innerText || "" : "";
    for (const el of each(excludeSels)) {
      const s = el.innerText;
      if (s && s.length > 0) t = t.split(s).join(" ");
    }
    return t;
  }

  /** {names, count}: other people from the video tiles and the participant list; count from the badge. */
  function scanParticipants(cfg) {
    const names = new Set();
    for (const el of each(cfg.tile)) {
      const n = nameOf(el, cfg.tile_name, cfg.name_attrs);
      if (n && !ignored(n, cfg)) names.add(n);
    }
    for (const el of each(cfg.list_item)) {
      const n = nameOf(el, cfg.list_name, cfg.name_attrs);
      if (n && !ignored(n, cfg)) names.add(n);
    }
    let count = null;
    for (const el of each(cfg.count)) {
      const attr = el.getAttribute("data-participant-count");
      let m = attr ? [attr, attr] : null;
      if (!m) m = ((el.innerText || "") + " " + (el.getAttribute("aria-label") || "")).match(/\b(\d{1,4})\b/);
      if (m) { count = parseInt(m[1], 10); break; }
    }
    return { names: [...names], count };
  }

  /** Names of the people whose tiles show the speaking indicator right now. */
  function scanSpeakers(cfg) {
    const out = new Set();
    for (const el of each(cfg.tile)) {
      if (matchesAny(el, cfg.speaking)) {
        const n = nameOf(el, cfg.tile_name, cfg.name_attrs);
        if (n) out.add(n);
      }
    }
    for (const el of each(cfg.active_name)) {
      const n = cleanName(textOf(el));
      if (n && visible(el)) out.add(n);
    }
    return [...out].filter((n) => !ignored(n, cfg));
  }

  /** Mark the largest visible presented-content element with data-ma-share; returns its size or null. */
  function findShare(cfg) {
    document.querySelectorAll("[data-ma-share]").forEach((n) => n.removeAttribute("data-ma-share"));
    const cands = each(cfg.selectors);
    const pats = (cfg.label_patterns || []).map((p) => p.toLowerCase());
    if (pats.length) {
      for (const tile of each(cfg.tiles)) {
        const label = ((tile.innerText || "") + " " + (tile.getAttribute("aria-label") || "")).toLowerCase();
        if (pats.some((p) => label.includes(p))) cands.push(...each([cfg.media || "video, canvas"], tile));
      }
    }
    let best = null, area = 0;
    for (const el of cands) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 80 || r.height < 45) continue;
      if (el.tagName === "VIDEO" && (el.readyState < 2 || !el.videoWidth)) continue;
      if (r.width * r.height > area) { best = el; area = r.width * r.height; }
    }
    if (!best) return null;
    best.setAttribute("data-ma-share", "1");
    const r = best.getBoundingClientRect();
    return { width: Math.round(r.width), height: Math.round(r.height), tag: best.tagName.toLowerCase() };
  }

  state.offline = !navigator.onLine;
  window.addEventListener("offline", () => { state.offline = true; });
  window.addEventListener("online", () => { state.offline = false; });

  window.__ma = {
    play, stopSpeaking, scanChat, markChatSeen, pageText, scanParticipants, scanSpeakers, findShare,
    state: () => ({
      remoteTracks: state.remoteTracks, captureRunning: state.captureRunning, speaking: state.speaking,
      chunksSent: state.chunksSent, errors: state.errors.slice(-5), camera: state.camera || "none",
      outputTaps: state.outputTaps || 0, offline: !!state.offline,
      outState: outCtx ? outCtx.state : "none", capState: capCtx ? capCtx.state : "none",
    }),
  };
})();
