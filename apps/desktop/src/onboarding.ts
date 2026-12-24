// First launch: welcome, privacy promise, Standard / Light, model download with progress,
// permissions, how Lumi may join, launch at login. Models are downloaded by the engine
// (POST /api/setup/install); progress arrives as `setup_progress` events.
import "../../../packages/ui/tokens.css";
import "./lib/base.css";
import "./lib/mascot.css";
import "./onboarding.css";
import { formatBytes, formatEta, formatRate } from "./lib/format";
import { mascotSvg, setMascot } from "./lib/mascot";
import { POLICY_CARDS } from "./lib/policy";
import { componentLabel, eta, friendlyError, initialSetup, PROFILE_INFO, rate, reduce, statusLabel, totals, visibleComponents, type SetupEvent, type SetupState } from "./lib/setup";
import { api, call, esc, inTauri, on, setDemo } from "./lib/tauri";
import { calendarView, canLeaveWelcome, loadAuth, onAccountClick, watchAuth, welcomeView } from "./account/onboarding";
import type { CompanionSettings, JoinPolicy, SetupComponent, SetupStatus, SystemInfo } from "./lib/types";

type Step = "welcome" | "calendar" | "privacy" | "setup" | "download" | "permissions" | "joining" | "finish";
const STEPS: Step[] = ["welcome", "calendar", "privacy", "setup", "download", "permissions", "joining", "finish"];
const RAIL: { step: Step; label: string }[] = [
  { step: "welcome", label: "Welcome" },
  { step: "privacy", label: "Your privacy" },
  { step: "setup", label: "Set up" },
  { step: "permissions", label: "Permissions" },
  { step: "joining", label: "Joining" },
  { step: "finish", label: "Done" },
];

const app = document.getElementById("app")!;
const ui = {
  step: "welcome" as Step,
  sys: null as SystemInfo | null,
  backendUp: false,
  profile: null as "standard" | "light" | null,
  setup: initialSetup as SetupState,
  policy: "ask" as JoinPolicy,
  launchAtLogin: true,
  showCompanion: true,
  mic: "unknown" as "unknown" | "granted" | "denied" | "checking",
  busy: false,
  error: "",
};

function dispatch(ev: SetupEvent) {
  ui.setup = reduce(ui.setup, ev);
  if (ui.step === "download" || ui.step === "setup") render();
  else renderMiniProgress();
}

// ------------------------------------------------------------------------------- views
function rail() {
  const current = ui.step === "download" ? "setup" : ui.step === "calendar" ? "welcome" : ui.step;
  const idx = RAIL.findIndex((r) => r.step === current);
  return `<aside class="rail">
    <div class="rail-brand"><span class="rail-orb">${mascotSvg("rail-lumi")}</span><span class="word">Lumi</span></div>
    <ol>${RAIL.map((r, i) => `<li class="${i < idx ? "done" : i === idx ? "now" : ""}"><span class="n">${i < idx ? "\u2713" : i + 1}</span>${r.label}</li>`).join("")}</ol>
    <div class="mini-progress" ${ui.setup.phase === "downloading" && ui.step !== "download" ? "" : "hidden"}></div>
  </aside>`;
}

function welcome() {
  return `<div class="hero">
    <div class="hero-orb">${mascotSvg("big")}</div>
    <h1>Hi, I'm Lumi.</h1>
    <p class="lede">Your meeting companion. Private by design.</p>
    <p class="muted">I sit quietly on the edge of your screen. When a meeting starts, I ask before I join, then take notes, answer questions with sources and translate, all on this computer.</p>
    <div class="nav"><button class="btn btn-primary btn-lg" data-go="privacy" autofocus>Get started</button></div>
  </div>`;
}

const ICONS = {
  device: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none"><rect x="3" y="4.5" width="18" height="12" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M8.5 20h7M12 16.5V20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  ask: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none"><path d="M5 5.5h14a1.5 1.5 0 011.5 1.5v8a1.5 1.5 0 01-1.5 1.5h-7l-4.5 3.5v-3.5H5A1.5 1.5 0 013.5 15V7A1.5 1.5 0 015 5.5z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  search: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none"><circle cx="11" cy="11" r="6" stroke="currentColor" stroke-width="1.6"/><path d="M15.5 15.5L20 20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  mic: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none"><rect x="9" y="3.5" width="6" height="11" rx="3" stroke="currentColor" stroke-width="1.6"/><path d="M6 11.5a6 6 0 0012 0M12 17.5V20.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  screen: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none"><rect x="3" y="4.5" width="18" height="12" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M7 20h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M9.5 10.5l2 2 3.5-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

function privacy() {
  const row = (icon: string, title: string, text: string) =>
    `<li><span class="ico">${icon}</span><div><b>${title}</b><p class="muted">${text}</p></div></li>`;
  return `<div class="page">
    <p class="eyebrow">Your privacy</p>
    <h1>Everything runs on this computer.</h1>
    <ul class="promises">
      ${row(ICONS.device, "Audio and notes stay here", "Listening, transcripts, summaries and answers are made on this computer. Nothing is sent to an AI service in the cloud.")}
      ${row(ICONS.ask, "I ask before I join", "You decide when I join a meeting, and you can stop me with one click.")}
      ${row(ICONS.search, "Only search words leave", "When I look something up, only the search words go to public search sites. No account, no tracking.")}
      ${row(ICONS.trash, "Your data, your call", "Delete a meeting, or everything, at any time.")}
    </ul>
    <div class="nav"><button class="btn btn-ghost" data-go="welcome">Back</button><button class="btn btn-primary btn-lg" data-go="setup">Sounds good</button></div>
  </div>`;
}

function setupView() {
  const rec = ui.sys?.recommended_profile ?? "standard";
  const chosen = ui.profile ?? rec;
  const mem = ui.sys ? formatBytes(ui.sys.total_memory_bytes).replace(/\.\d/, "") : "";
  const card = (p: "standard" | "light") => {
    const info = PROFILE_INFO[p];
    return `<label class="rcard profile">
      <input type="radio" name="profile" value="${p}" ${chosen === p ? "checked" : ""}/>
      <span class="dot"></span>
      <span class="grow"><b>${info.title} ${p === rec ? `<span class="badge">Recommended for this computer</span>` : ""}</b>
        <small>${info.detail}</small>
        <span class="meta"><span>${info.size} download</span><span>${info.memory}</span></span></span>
    </label>`;
  };
  const free = ui.setup.diskFree;
  return `<div class="page">
    <p class="eyebrow">Set up</p>
    <h1>How should I think?</h1>
    <p class="muted lead">I download what I need once, then everything works offline.${mem ? ` This computer has ${esc(mem)} of memory.` : ""}</p>
    <div class="cards">${card("standard")}${card("light")}</div>
    ${free != null ? `<p class="small muted">${formatBytes(free)} free on this disk.</p>` : ""}
    ${!ui.backendUp ? `<p class="small muted waiting"><span class="spinner"></span> Getting my engine ready\u2026</p>` : ""}
    ${ui.error ? `<p class="error">${esc(ui.error)}</p>` : ""}
    <div class="nav"><button class="btn btn-ghost" data-go="privacy">Back</button>
      <button class="btn btn-primary btn-lg" data-act="install" ${!ui.backendUp || ui.busy ? "disabled" : ""}>Download and continue</button></div>
  </div>`;
}

function componentRow(c: SetupComponent) {
  const l = componentLabel(c.id);
  const pct = c.status === "ready" ? 100 : c.size_bytes ? Math.floor((Math.min(c.downloaded_bytes, c.size_bytes) / c.size_bytes) * 100) : 0;
  return `<li class="comp ${c.status}" title="${esc(l.detail)}">
    <span class="state" aria-hidden="true">${c.status === "ready" ? "\u2713" : c.status === "error" ? "!" : ""}</span>
    <div class="grow">
      <div class="comp-top"><b>${l.name}</b><span class="muted small">${formatBytes(c.size_bytes)} \u00b7 ${statusLabel(c)}${c.status === "downloading" ? ` ${pct}%` : ""}</span></div>
      <div class="bar thin"><i style="width:${pct}%"></i></div>
    </div>
  </li>`;
}

function downloadView() {
  const s = ui.setup;
  const t = totals(s);
  const r = rate(s);
  const left = eta(s);
  const comps = visibleComponents(s);
  const failed = comps.find((c) => c.status === "error");
  const title =
    s.phase === "done" ? "All set." : s.phase === "paused" ? "Paused." : s.phase === "error" ? "I couldn't finish the download." : "Downloading what I need\u2026";
  return `<div class="page">
    <p class="eyebrow">Set up \u00b7 ${esc(PROFILE_INFO[s.profile ?? ui.profile ?? "standard"].title)}</p>
    <div class="dl-head">
      <div class="ring" style="--p:${t.percent}"><span>${t.percent}<small>%</small></span></div>
      <div><h1>${title}</h1>
        <p class="muted">${s.phase === "done" ? "Everything is downloaded and checked." : `${formatBytes(t.downloaded)} of ${formatBytes(t.total)}${r ? ` \u00b7 ${formatRate(r)}` : ""}${left != null ? ` \u00b7 ${formatEta(left)}` : ""}`}</p></div>
    </div>
    <ul class="comps">${comps.map(componentRow).join("")}</ul>
    ${s.phase === "error" ? `<p class="error">${esc(friendlyError(failed?.error ?? s.error))}</p>` : ""}
    <div class="nav">
      ${s.phase === "downloading" ? `<button class="btn btn-ghost" data-act="cancel">Cancel</button><button class="btn" data-act="pause">Pause</button>` : ""}
      ${s.phase === "paused" || s.phase === "error" ? `<button class="btn btn-ghost" data-act="cancel">Choose again</button><button class="btn" data-act="resume">${s.phase === "error" ? "Try again" : "Resume"}</button>` : ""}
      <button class="btn btn-primary btn-lg" data-go="permissions">${s.phase === "done" ? "Continue" : s.phase === "downloading" ? "Continue while I download" : "Continue for now"}</button>
    </div>
  </div>`;
}

function permissions() {
  const os = ui.sys?.os ?? "linux";
  const micState =
    ui.mic === "granted" ? `<span class="badge badge-green">Allowed</span>` : ui.mic === "denied" ? `<span class="badge">Not allowed yet</span>` : "";
  const mac = os === "macos";
  const win = os === "windows";
  return `<div class="page">
    <p class="eyebrow">Permissions</p>
    <h1>What I need to listen.</h1>
    <p class="muted lead">I only listen after you say I can join a meeting.</p>
    <ul class="perms">
      <li><span class="ico">${ICONS.mic}</span><div class="grow"><b>Microphone ${micState}</b>
        <p class="muted">${mac ? "macOS asks once. Choose Allow when it does." : win ? "Make sure \u201cLet desktop apps access your microphone\u201d is on in Windows privacy settings." : "Nothing to allow on Linux: I use your sound system's default microphone."}</p></div>
        ${mac ? `<button class="btn" data-act="mic">${ui.mic === "checking" ? "Checking\u2026" : "Allow microphone"}</button>` : win ? `<button class="btn" data-act="open-mic">Open settings</button>` : ""}
      </li>
      ${mac ? `<li><span class="ico">${ICONS.screen}</span><div class="grow"><b>Screen &amp; System Audio Recording</b>
        <p class="muted">Lets me notice meetings in your browser by their window title. I never record your screen. Hearing the other people's voices directly is coming soon on Mac; today I listen through your microphone, so use speakers or tell me to join as a participant.</p></div>
        <button class="btn" data-act="open-screen">Open settings</button></li>` : ""}
      ${!mac ? `<li><span class="ico">${ICONS.screen}</span><div class="grow"><b>What you hear</b>
        <p class="muted">${win ? "I listen to your speakers or headphones too, so I hear everyone in the call. No extra permission." : "I listen to your speakers or headphones too (your sound system's monitor), so I hear everyone in the call."}</p></div></li>` : ""}
    </ul>
    <div class="nav"><button class="btn btn-ghost" data-go="${ui.setup.phase === "unknown" ? "setup" : "download"}">Back</button><button class="btn btn-primary btn-lg" data-go="joining">Continue</button></div>
  </div>`;
}

function joining() {
  return `<div class="page">
    <p class="eyebrow">Joining</p>
    <h1>When should I join?</h1>
    <p class="muted lead">You can change this any time, also per app, in Settings.</p>
    <div class="cards compact">${POLICY_CARDS.map(
      (c) => `<label class="rcard"><input type="radio" name="policy" value="${c.value}" ${ui.policy === c.value ? "checked" : ""}/>
        <span class="dot"></span><span><b>${esc(c.title)}${c.value === "ask" ? ` <span class="badge">Default</span>` : ""}</b><small>${esc(c.detail)}</small></span></label>`,
    ).join("")}</div>
    <div class="nav"><button class="btn btn-ghost" data-go="permissions">Back</button><button class="btn btn-primary btn-lg" data-go="finish">Continue</button></div>
  </div>`;
}

function finish() {
  const t = totals(ui.setup);
  const downloading = ui.setup.phase === "downloading" || ui.setup.phase === "paused";
  return `<div class="page finish">
    <div class="hero-orb small">${mascotSvg("big")}</div>
    <h1>You're all set.</h1>
    <p class="muted lead">I'll wait on the edge of your screen. Click me any time, drag me to the other side, or right-click for more.</p>
    <div class="toggles">
      <label class="toggle"><span><b>Open Lumi when I log in</b><small class="muted">So I'm ready for your first meeting of the day.</small></span>
        <span class="switch"><input type="checkbox" name="login" ${ui.launchAtLogin ? "checked" : ""}/><span></span></span></label>
      <label class="toggle"><span><b>Show me on the edge of the screen</b><small class="muted">Turn off to keep me in the ${ui.sys?.os === "macos" ? "menu bar" : "tray"} only.</small></span>
        <span class="switch"><input type="checkbox" name="companion" ${ui.showCompanion ? "checked" : ""}/><span></span></span></label>
    </div>
    ${downloading ? `<p class="small muted">${ui.setup.phase === "paused" ? "The download is paused" : `Still downloading (${t.percent}%)`}. I'll be ready to join meetings once it's done.</p>` : ""}
    ${ui.error ? `<p class="error">${esc(ui.error)}</p>` : ""}
    <div class="nav"><button class="btn btn-ghost" data-go="joining">Back</button><button class="btn btn-primary btn-lg" data-act="finish" ${ui.busy ? "disabled" : ""}>Finish</button></div>
  </div>`;
}

let renderedStep: Step | null = null;

function render() {
  const fresh = renderedStep !== ui.step;
  renderedStep = ui.step;
  // v4: the welcome is the sign-in screen ("Continue with ..."), then the calendar step
  const view = { welcome: () => welcomeView(mascotSvg("big"), welcome), calendar: calendarView, privacy, setup: setupView, download: downloadView, permissions, joining, finish }[ui.step]();
  const scroll = app.querySelector(".content")?.scrollTop ?? 0;
  app.innerHTML = `<div class="shell ${ui.step} ${fresh ? "" : "settled"}">${rail()}<main class="content" data-step="${ui.step}">${view}</main></div>`;
  if (!fresh) app.querySelector(".content")!.scrollTop = scroll;
  setMascot(app.querySelector<HTMLElement>(".rail .lumi"), ui.step === "download" && ui.setup.phase === "downloading" ? "thinking" : "idle");
  const big = app.querySelector<HTMLElement>(".hero-orb .lumi");
  setMascot(big, ui.step === "welcome" ? "asking" : "idle");
  renderMiniProgress();
  if (fresh) app.querySelector<HTMLElement>("[autofocus]")?.focus();
}

function renderMiniProgress() {
  const el = app.querySelector<HTMLElement>(".mini-progress");
  if (!el) return;
  const show = (ui.setup.phase === "downloading" || ui.setup.phase === "paused") && ui.step !== "download";
  el.hidden = !show;
  if (show) {
    const t = totals(ui.setup);
    el.innerHTML = `<span class="small muted">${ui.setup.phase === "paused" ? "Download paused" : "Downloading"} \u00b7 ${t.percent}%</span><div class="bar thin"><i style="width:${t.percent}%"></i></div>`;
  }
}

// ------------------------------------------------------------------------------- actions
async function go(step: Step) {
  // nobody gets past the welcome without signing in (unless this copy of Lumi allows skipping)
  if (step !== "welcome" && step !== "calendar" && !canLeaveWelcome()) step = "welcome";
  ui.step = step;
  ui.error = "";
  render();
  await call("onboarding_set_step", { step, profile: ui.profile }).catch(() => {});
  if (step === "setup") void refreshStatus();
}

async function refreshStatus() {
  try {
    const st = await api<SetupStatus>("GET", "/api/setup/status");
    dispatch({ type: "status", status: st });
    return st;
  } catch {
    return null;
  }
}

async function install(profile?: "standard" | "light") {
  ui.busy = true;
  ui.error = "";
  render();
  try {
    await api("POST", "/api/setup/install", profile ? { profile } : {});
    dispatch({ type: "started" });
    await call("onboarding_set_step", { step: "download", profile: profile ?? ui.profile, setupStarted: true });
    ui.step = "download";
    await refreshStatus();
  } catch (e) {
    ui.error = `I couldn't start the download: ${String(e).replace(/^Error:\s*/, "")}`;
  } finally {
    ui.busy = false;
    render();
  }
}

app.addEventListener("click", async (ev) => {
  const t = ev.target as HTMLElement;
  if (await onAccountClick(t, { render, go: (s) => go(s as Step) })) return;
  const goEl = t.closest<HTMLElement>("[data-go]");
  if (goEl) return go(goEl.dataset.go as Step);
  const act = t.closest<HTMLElement>("[data-act]")?.dataset.act;
  switch (act) {
    case "install": {
      const p = (app.querySelector<HTMLInputElement>("input[name=profile]:checked")?.value ?? "standard") as "standard" | "light";
      ui.profile = p;
      if (ui.setup.phase === "done" && ui.setup.profile === p) return go("permissions");
      return install(p);
    }
    case "pause":
      await api("POST", "/api/setup/cancel").catch(() => {});
      dispatch({ type: "paused" });
      return;
    case "resume":
      return install(ui.profile ?? undefined);
    case "cancel":
      await api("POST", "/api/setup/cancel").catch(() => {});
      dispatch({ type: "paused" });
      await call("onboarding_set_step", { step: "setup", setupStarted: false }).catch(() => {});
      return go("setup");
    case "mic":
      ui.mic = "checking";
      render();
      ui.mic = (await call<boolean>("request_microphone").catch(() => false)) ? "granted" : "denied";
      return render();
    case "open-mic":
      return call("open_system_settings", { pane: "microphone" });
    case "open-screen":
      return call("open_system_settings", { pane: "screen" });
    case "finish": {
      ui.busy = true;
      render();
      try {
        await call("companion_update_settings", { patch: { join_policy: ui.policy } }).catch(() => {});
        await call("onboarding_finish", { launchAtLogin: ui.launchAtLogin, showCompanion: ui.showCompanion });
      } catch (e) {
        ui.error = String(e);
        ui.busy = false;
        render();
      }
      return;
    }
  }
});

app.addEventListener("change", (ev) => {
  const t = ev.target as HTMLInputElement;
  if (t.name === "profile") ui.profile = t.value as "standard" | "light";
  if (t.name === "policy") {
    ui.policy = t.value as JoinPolicy;
    void call("companion_update_settings", { patch: { join_policy: ui.policy } }).catch(() => {});
  }
  if (t.name === "login") ui.launchAtLogin = t.checked;
  if (t.name === "companion") ui.showCompanion = t.checked;
});

// ------------------------------------------------------------------------------- start
interface Status {
  backend: { up: boolean };
}
interface DesktopSettings {
  onboarding_step: string | null;
  setup_profile: "standard" | "light" | null;
  setup_started: boolean;
  companion: CompanionSettings;
}

async function start() {
  if (!inTauri) installDemo();
  ui.sys = await call<SystemInfo>("system_info").catch(() => null);
  const s = await call<DesktopSettings>("get_settings").catch(() => null);
  if (s) {
    ui.profile = s.setup_profile;
    ui.policy = s.companion?.join_policy ?? "ask";
    if (s.onboarding_step && STEPS.includes(s.onboarding_step as Step)) ui.step = s.onboarding_step as Step;
  }
  if (inTauri) {
    await loadAuth();
    await watchAuth(render);
    if (!canLeaveWelcome()) ui.step = "welcome";
  }
  await on<{ type: string; data: SetupComponent & { ready?: boolean } }>("lumi://setup", (e) => {
    if (e.type === "setup_progress") dispatch({ type: "progress", component: e.data, at: Date.now() });
    if (e.type === "setup_done") dispatch({ type: "done", ready: !!e.data.ready });
  });
  await on<Status>("services-status", async (st) => {
    const was = ui.backendUp;
    ui.backendUp = st.backend.up;
    if (!was && ui.backendUp) {
      const status = await refreshStatus();
      // resume an interrupted download after a restart
      if (status && !status.ready && s?.setup_started && !status.components.some((c) => ["queued", "downloading", "verifying"].includes(c.status))) {
        void install(ui.profile ?? status.profile);
      }
      render();
    } else if (was !== ui.backendUp) render();
  });
  const st = await call<Status>("get_status").catch(() => null);
  ui.backendUp = !!st?.backend.up;
  if (ui.backendUp) {
    const status = await refreshStatus();
    if (status && !status.ready && s?.setup_started && !status.components.some((c) => ["queued", "downloading", "verifying"].includes(c.status))) {
      void install(ui.profile ?? status.profile);
    }
  }
  render();
  // safety net: refresh the progress every 5 s while downloading (events can be missed while the
  // engine restarts)
  window.setInterval(() => {
    if (ui.backendUp && (ui.setup.phase === "downloading" || ui.step === "download")) void refreshStatus();
  }, 5000);
}

function installDemo() {
  const step = new URLSearchParams(location.search).get("step");
  if (step) ui.step = step as Step;
  const comps: SetupComponent[] = [
    { id: "llm", name: "", description: "", size_bytes: 2_497_000_000, downloaded_bytes: 1_120_000_000, status: "downloading" },
    { id: "whisper", name: "", description: "", size_bytes: 486_000_000, downloaded_bytes: 486_000_000, status: "ready" },
    { id: "embedding", name: "", description: "", size_bytes: 84_000_000, downloaded_bytes: 0, status: "queued" },
    { id: "voice", name: "", description: "", size_bytes: 63_500_000, downloaded_bytes: 63_500_000, status: "ready" },
    { id: "vad", name: "", description: "", size_bytes: 2_300_000, downloaded_bytes: 2_300_000, status: "ready" },
  ];
  setDemo((cmd, args) => {
    if (cmd === "system_info") return { os: "macos", arch: "aarch64", total_memory_bytes: 17_179_869_184, recommended_profile: "standard", version: "1.0.0" };
    if (cmd === "get_status") return { backend: { up: true } };
    if (cmd === "get_settings") return { onboarding_step: step, setup_profile: "standard", setup_started: false, companion: { join_policy: "ask" } };
    if (cmd === "api_request" && (args as { path: string }).path === "/api/setup/status")
      return { ready: false, profile: "standard", disk_free_bytes: 212_000_000_000, components: comps };
    return null;
  });
}

void start();
