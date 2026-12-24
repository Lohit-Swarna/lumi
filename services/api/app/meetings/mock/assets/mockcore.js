// Shared engine of the bundled mock meetings (meet.html, teams.html, zoom.html).
//
// Each page imitates the DOM of the real web client (same aria-labels, data-tid attributes and class names
// as selectors/<platform>.json) and registers an adapter with MockCore.install(). MockCore runs the
// scenario: lobby and admission, decline, sign-in required, removal, host mute, end of call, network drop
// (recovering or not), people joining and leaving, active speakers, screen sharing and chat. A local WebRTC
// loopback "far end" carries a scripted participant's voice to the bot and measures the bot's microphone.
//
// URL parameters: admit_ms, deny, auth, invalid, ended_before, chat_before, people=Priya,Sam,
// broken=chat,participants, drop_after_ms (every join fails after that long), mute_on_entry, plus
// platform parameters handled by the page (launcher, need_pwd, terms, not_started_ms).
window.MockCore = (() => {
  const params = new URLSearchParams(location.search);
  const stats = {
    botAudioPeak: 0, botAudioSeconds: 0, chats: [], joinedName: "", said: 0, joins: 0, admitted: false,
    cameraOnAtJoin: null, micOnAtJoin: null, audioJoined: false, left: false, termsAccepted: false,
    passcodeEntered: "",
  };
  let farCtx, participantDest, pcNear, pcFar, botStream, playCtx;
  let room = null;
  let people = (params.get("people") ?? "Priya,Sam").split(",").map((s) => s.trim()).filter(Boolean);
  let speaking = new Set();
  let micMuted = false;
  let inCall = false;
  const broken = new Set((params.get("broken") || "").split(",").filter(Boolean));
  const audioVia = params.get("audio_via") || "webrtc";

  // ---------------------------------------------------------------- media
  async function connect() {
    const FarPC = window.__maOriginalRTCPeerConnection || window.RTCPeerConnection;
    pcFar = new FarPC();
    pcNear = new RTCPeerConnection(); // patched by the bot (if present), like a real meeting's connection
    farCtx = new AudioContext({ sampleRate: 48000 });
    participantDest = farCtx.createMediaStreamDestination();
    const hum = farCtx.createConstantSource(); const g = farCtx.createGain(); g.gain.value = 0.00001;
    hum.connect(g).connect(participantDest); hum.start();
    if (audioVia === "webrtc") pcFar.addTrack(participantDest.stream.getAudioTracks()[0], participantDest.stream);
    pcFar.ontrack = (ev) => monitorBot(ev.track);
    botStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    botStream.getTracks().forEach((t) => pcNear.addTrack(t, botStream));
    const self = document.getElementById("self-view");
    if (self) { self.muted = true; self.srcObject = new MediaStream(botStream.getVideoTracks()); self.play().catch(() => {}); }
    pcNear.onicecandidate = (e) => e.candidate && pcFar.addIceCandidate(e.candidate);
    pcFar.onicecandidate = (e) => e.candidate && pcNear.addIceCandidate(e.candidate);
    const offer = await pcNear.createOffer(); await pcNear.setLocalDescription(offer);
    await pcFar.setRemoteDescription(offer);
    const answer = await pcFar.createAnswer(); await pcFar.setLocalDescription(answer);
    await pcNear.setRemoteDescription(answer);
  }

  function monitorBot(track) {
    if (track.kind !== "audio") return;
    const ctx = new AudioContext();
    const stream = new MediaStream([track]);
    const sink = new Audio(); sink.muted = true; sink.srcObject = stream; sink.play().catch(() => {});
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser(); an.fftSize = 2048; src.connect(an);
    const buf = new Float32Array(an.fftSize);
    setInterval(() => {
      an.getFloatTimeDomainData(buf);
      let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v));
      stats.botAudioPeak = Math.max(stats.botAudioPeak, peak);
      if (peak > 0.02) stats.botAudioSeconds += 0.05;
      const ind = document.getElementById("bot-speaking");
      if (ind) ind.style.opacity = peak > 0.02 ? "1" : "0.25";
    }, 50);
  }

  async function decode(ctx, source) {
    let buf;
    if (source.startsWith("data:") || source.startsWith("http") || source.startsWith("/")) {
      buf = await (await fetch(source)).arrayBuffer();
    } else {
      const bin = atob(source); const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      buf = u.buffer;
    }
    return await ctx.decodeAudioData(buf);
  }

  // play a WAV (URL or base64) as the remote participant's voice; resolves when finished
  async function say(source) {
    if (!farCtx) throw new Error("not in call");
    let node, audio;
    if (audioVia === "webaudio") {
      // like Zoom's web client: decoded in the page and played through WebAudio, no WebRTC audio track
      playCtx = playCtx || new AudioContext({ sampleRate: 48000 });
      await playCtx.resume();
      audio = await decode(playCtx, source);
      node = playCtx.createBufferSource(); node.buffer = audio; node.connect(playCtx.destination);
    } else {
      await farCtx.resume();
      audio = await decode(farCtx, source);
      node = farCtx.createBufferSource(); node.buffer = audio; node.connect(participantDest);
    }
    stats.said++;
    return await new Promise((r) => { node.onended = () => r(audio.duration); node.start(); });
  }

  /** Average colour of the centre of the bot's own camera picture (what others see). */
  function selfViewColor() {
    const v = document.getElementById("self-view");
    if (!v || !v.videoWidth) return null;
    const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight;
    const g = c.getContext("2d"); g.drawImage(v, 0, 0);
    const d = g.getImageData(Math.floor(c.width / 2) - 10, Math.floor(c.height / 2) - 30, 20, 20).data;
    let r = 0, gg = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4;
    return { r: Math.round(r / n), g: Math.round(gg / n), b: Math.round(b / n), width: v.videoWidth, height: v.videoHeight };
  }

  // ---------------------------------------------------------------- scenario
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Called by the page when the bot pressed Join. */
  async function requestToJoin(name) {
    stats.joinedName = name;
    stats.joins++;
    if (params.get("auth")) return room.show("auth");
    if (params.get("invalid")) return room.show("invalid");
    if (params.get("ended_before")) return room.show("ended");
    if (room.beforeLobby) { const stop = await room.beforeLobby(); if (stop) return; }
    room.show("waiting");
    await wait(parseInt(params.get("admit_ms") || "1200", 10));
    if (params.get("deny")) return room.show("denied");
    room.show("call");
    inCall = true;
    stats.admitted = true;
    applyBroken();
    render();
    if (params.get("mute_on_entry")) setMic(true, "entry");
    if (!room.connectOnAudioJoin) await connect();
    if (params.get("chat_before")) room.addChat("Alice", "message from before the bot joined");
    const dropAfter = parseInt(params.get("drop_after_ms") || "0", 10);
    if (dropAfter) setTimeout(() => dropNetwork({ ms: 300, recover: false }), dropAfter);
  }

  function applyBroken() {
    for (const group of broken) for (const el of document.querySelectorAll(`[data-mock-group~="${group}"]`)) el.remove();
  }

  function render() {
    if (broken.has("participants")) return;
    room.renderPeople(people, speaking);
  }

  let lockedMute = false;
  function setMic(muted, by) {
    micMuted = muted;
    if (by) lockedMute = true;  // the host muted the bot: it can't unmute itself
    room.setMicButton(muted);
  }
  function botToggleMic() {
    if (micMuted && lockedMute) { toast(room.texts.cantUnmute || "You can't unmute yourself"); return; }
    setMic(!micMuted);
  }

  function toast(text, ms = 4000) {
    let t = document.getElementById("mock-toast");
    if (!t) {
      t = document.createElement("div"); t.id = "mock-toast"; t.setAttribute("role", "alert"); t.setAttribute("aria-live", "assertive");
      t.style.cssText = "position:fixed;top:12px;left:50%;transform:translateX(-50%);background:#333;color:#fff;padding:8px 14px;border-radius:6px;z-index:99";
      document.body.appendChild(t);
    }
    t.textContent = text; t.style.display = "block";
    clearTimeout(t._h); t._h = setTimeout(() => { t.style.display = "none"; }, ms);
  }

  function dropNetwork({ ms = 2000, recover = true } = {}) {
    room.banner(room.texts.networkLost);
    window.dispatchEvent(new Event("offline"));
    setTimeout(() => {
      window.dispatchEvent(new Event("online"));
      room.banner(null);
      if (!recover) { inCall = false; room.show("disconnected"); }
    }, ms);
  }

  let shareTimer = null;
  function share(on = true, presenter = "Priya") {
    room.share(on ? presenter : null);
    clearInterval(shareTimer);
    const c = document.getElementById("share-canvas");
    if (on && c) {
      const g = c.getContext("2d"); let t = 0;
      const draw = () => {
        t++;
        g.fillStyle = "#ffffff"; g.fillRect(0, 0, c.width, c.height);
        g.fillStyle = "#1a73e8"; g.fillRect(40, 40, c.width - 80, 70);
        g.fillStyle = "#202124"; g.font = "bold 36px sans-serif"; g.fillText("Q3 roadmap", 60, 90);
        g.fillStyle = "#e8710a"; g.fillRect(60 + (t % 50), 160, 200, 120);
      };
      draw(); shareTimer = setInterval(draw, 200);
    }
  }

  function install(adapter) {
    room = adapter;
    window.mock = {
      say, stats: () => ({ ...stats, inCall, micMuted, people: [...people], speaking: [...speaking] }),
      endCall: () => { inCall = false; room.show("ended"); },
      postChat: (sender, text) => room.addChat(sender, text),
      remove: () => { inCall = false; room.show("removed"); },
      hostMute: (by = "Priya") => { setMic(true, by); toast(room.texts.mutedBy(by)); },
      dropNetwork,
      setSpeaker: (name) => { speaking = new Set(name ? [name] : []); render(); },
      setSpeakers: (names) => { speaking = new Set(names || []); render(); },
      setParticipants: (names) => { people = [...names]; speaking = new Set([...speaking].filter((n) => people.includes(n))); render(); },
      share, selfViewColor,
    };
  }

  return { params, stats, connect, say, install, requestToJoin, botToggleMic, setMic, toast, wait,
           get inCall() { return inCall; }, set inCall(v) { inCall = v; }, get micMuted() { return micMuted; } };
})();
