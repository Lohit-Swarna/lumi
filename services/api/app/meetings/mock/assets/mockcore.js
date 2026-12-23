// Shared engine of the bundled mock meetings: a local WebRTC loopback "far end" with a scripted
// participant, so the bot's audio tap, synthetic microphone and chat can be exercised end to end.
window.MockCore = (() => {
  const params = new URLSearchParams(location.search);
  const stats = { botAudioPeak: 0, botAudioSeconds: 0, chats: [], joinedName: "", said: 0 };
  let farCtx, participantDest, pcNear, pcFar;

  async function connect() {
    const FarPC = window.__maOriginalRTCPeerConnection || window.RTCPeerConnection;
    pcFar = new FarPC();
    pcNear = new RTCPeerConnection(); // patched by the bot (if present), like a real meeting's connection
    farCtx = new AudioContext({ sampleRate: 48000 });
    participantDest = farCtx.createMediaStreamDestination();
    const hum = farCtx.createConstantSource(); const g = farCtx.createGain(); g.gain.value = 0.00001;
    hum.connect(g).connect(participantDest); hum.start();
    pcFar.addTrack(participantDest.stream.getAudioTracks()[0], participantDest.stream);
    pcFar.ontrack = (ev) => monitorBot(ev.track);
    const mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    mic.getTracks().forEach((t) => pcNear.addTrack(t, mic));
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

  // play a WAV (URL or base64) as the remote participant's voice; resolves when finished
  async function say(source) {
    if (!farCtx) throw new Error("not in call");
    await farCtx.resume();
    let buf;
    if (source.startsWith("data:") || source.startsWith("http") || source.startsWith("/")) {
      buf = await (await fetch(source)).arrayBuffer();
    } else {
      const bin = atob(source); const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      buf = u.buffer;
    }
    const audio = await farCtx.decodeAudioData(buf);
    const node = farCtx.createBufferSource(); node.buffer = audio; node.connect(participantDest);
    stats.said++;
    return await new Promise((r) => { node.onended = () => r(audio.duration); node.start(); });
  }

  return { params, stats, connect, say };
})();
