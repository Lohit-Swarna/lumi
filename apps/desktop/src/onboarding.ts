// First launch, kept short: sign in (and, for Google or Microsoft, the calendar), then one "Get ready"
// screen (the privacy promise and what to download, the right size already picked for this computer),
// then one "Almost done" screen (microphone, when to join, launch at login). The download runs in the
// background from the moment it starts; its details are one click away. Models are downloaded by the
// engine (POST /api/setup/install); progress arrives as `setup_progress` events.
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

type Step = "welcome" | "calendar" | "privacy" | "download" | "prefs";
const STEPS: Step[] = ["welcome", "calendar", "privacy", "download", "prefs"];
/** Steps saved by earlier versions of the app, so an interrupted first run picks up in the right place. */
const OLD_STEPS: Record<string, Step> = { setup: "privacy", permissions: "prefs", joining: "prefs", finish: "prefs" };
const RAIL: { step: Step; label: string }[] = [
  { step: "welcome", label: "Sign in" },
  { step: "privacy", label: "Get ready" },
  { step: "prefs", label: "Almost done" },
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
  /** "Choose again" was pressed: the download is stopped and the size can be picked again */
  choosing: false,
  mic: "unknown" as "unknown" | "granted" | "denied" | "checking",
  busy: false,
  error: "",
};

function dispatch(ev: SetupEvent) {
  const before = ui.setup.phase;
  ui.setup = reduce(ui.setup, ev);
  // the pages that show the download follow every byte; the others only change when the phase does
  if (ui.step === "download" || ui.step === "privacy" || before !== ui.setup.phase) render();
  else renderMiniProgress();
}

// ------------------------------------------------------------------------------- views
function rail() {
  const current = ui.step === "download" ? "privacy" : ui.step === "calendar" ? "welcome" : ui.step;
  const idx = RAIL.findIndex((r) => r.step === current);
  return `<aside class="rail">
    <div class="rail-brand"><span class="rail-orb">${mascotSvg("rail-lumi")}</span><span class="word">Lumi</span></div>
    <ol>${RAIL.map((r, i) => `<li class="${i < idx ? "done" : i === idx ? "now" : ""}"><span class="n">${i < idx ? "\u2713" : i + 1}</span>${r.label}</li>`).join("")}</ol>
    <button class="mini-progress" data-go="download" hidden></button>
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
  device: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none"><rect x="3" y="4.5" width="18" height="12" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M8.5 20h7M12 16.5V20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  ask: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none"><path d="M5 5.5h14a1.5 1.5 0 011.5 1.5v8a1.5 1.5 0 01-1.5 1.5h-7l-4.5 3.5v-3.5H5A1.5 1.5 0 013.5 15V7A1.5 1.5 0 015 5.5z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  search: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none"><circle cx="11" cy="11" r="6" stroke="currentColor" stroke-width="1.6"/><path d="M15.5 15.5L20 20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  mic: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none"><rect x="9" y="3.5" width="6" height="11" rx="3" stroke="currentColor" stroke-width="1.6"/><path d="M6 11.5a6 6 0 0012 0M12 17.5V20.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  screen: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none"><rect x="3" y="4.5" width="18" height="12" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M7 20h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M9.5 10.5l2 2 3.5-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

/** The download in one line, for the pages that aren't about it. */
function downloadLine(): string {
  const s = ui.setup;
  const t = totals(s);
  const left = eta(s);
  if (s.phase === "done") return `<span class="ok-dot"></span>Everything is downloaded. I'm ready for your next meeting.`;
  if (s.phase === "error") return `<span class="bad-dot"></span>${esc(friendlyError(visibleComponents(s).find((c) => c.status === "error")?.error ?? s.error))}`;
  if (s.phase === "paused") return `Download paused at ${t.percent}%.`;
  if (s.phase === "downloading") return `Downloading in the background: ${t.percent}%${left != null ? `, ${formatEta(left)}` : ""}.`;
  return "";
}

/** "Get ready": the privacy promise and what to download, on one screen. */
function privacy() {
  const rec = ui.sys?.recommended_profile ?? "standard";
  const chosen = ui.profile ?? rec;
  const s = ui.setup;
  const started = !ui.choosing && (s.phase === "downloading" || s.phase === "paused" || s.phase === "done" || s.phase === "error");
  const promise = (icon: string, title: string, text: string) =>
    `<li><span class="ico">${icon}</span><div><b>${title}</b><p class="muted">${text}</p></div></li>`;
  const card = (p: "standard" | "light") => {
    const info = PROFILE_INFO[p];
    return `<label class="rcard profile">
      <input type="radio" name="profile" value="${p}" ${chosen === p ? "checked" : ""} ${started && s.phase !== "error" ? "disabled" : ""}/>
      <span class="dot"></span>
      <span class="grow"><b>${info.title} ${p === rec ? `<span class="badge">Best for this computer</span>` : ""}</b>
        <small>${info.detail}</small>
        <span class="meta"><span>${info.size}</span><span>${info.memory}</span></span></span>
    </label>`;
  };
  const free = s.diskFree;
  const sameDone = s.phase === "done" && (s.profile ?? chosen) === chosen;
  const primary = !ui.backendUp
    ? `<button class="btn btn-primary btn-lg" disabled><span class="spinner"></span> Getting ready\u2026</button>`
    : started && s.phase !== "error"
      ? `<button class="btn btn-primary btn-lg" data-go="prefs" autofocus>Continue</button>`
      : `<button class="btn btn-primary btn-lg" data-act="install" ${ui.busy ? "disabled" : ""} autofocus>${sameDone ? "Continue" : "Download and continue"}</button>`;
  return `<div class="page">
    <p class="eyebrow">Get ready</p>
    <h1>Everything runs on this computer.</h1>
    <ul class="promises grid2">
      ${promise(ICONS.device, "Audio and notes stay here", "Nothing goes to an AI service in the cloud.")}
      ${promise(ICONS.ask, "I ask before I join", "And you can stop me with one click.")}
      ${promise(ICONS.search, "Only search words leave", "When I look something up. No account, no tracking.")}
      ${promise(ICONS.trash, "Your data, your call", "Delete a meeting, or everything, any time.")}
    </ul>
    <h2 class="section">What I download once</h2>
    <div class="cards two">${card("standard")}${card("light")}</div>
    ${started ? `<button class="dl-inline" data-go="download">${downloadLine()} <span class="link">${s.phase === "error" ? "See why" : "Details"}</span></button>` : `<p class="small muted">Then I work offline.${free != null ? ` ${formatBytes(free)} free on this disk.` : ""}</p>`}
    ${ui.error ? `<p class="error">${esc(ui.error)}</p>` : ""}
    <div class="nav"><button class="btn btn-ghost" data-go="welcome">Back</button>${primary}</div>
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

/** The download in detail: reached from the progress in the rail or "Details". */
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
    <p class="eyebrow">Download \u00b7 ${esc(PROFILE_INFO[s.profile ?? ui.profile ?? "standard"].title)}</p>
    <div class="dl-head">
      <div class="ring" style="--p:${t.percent}"><span>${t.percent}<small>%</small></span></div>
      <div><h1>${title}</h1>
        <p class="muted">${s.phase === "done" ? "Everything is downloaded and checked." : `${formatBytes(t.downloaded)} of ${formatBytes(t.total)}${r ? ` \u00b7 ${formatRate(r)}` : ""}${left != null ? ` \u00b7 ${formatEta(left)}` : ""}`}</p></div>
    </div>
    <ul class="comps">${comps.map(componentRow).join("")}</ul>
    ${s.phase === "error" ? `<p class="error">${esc(friendlyError(failed?.error ?? s.error))}</p>` : ""}
    <div class="nav">
      ${s.phase === "downloading" ? `<button class="btn btn-ghost" data-act="cancel">Stop and choose again</button><button class="btn" data-act="pause">Pause</button>` : ""}
      ${s.phase === "paused" || s.phase === "error" ? `<button class="btn btn-ghost" data-act="cancel">Choose again</button><button class="btn" data-act="resume">${s.phase === "error" ? "Try again" : "Resume"}</button>` : ""}
      <button class="btn btn-primary btn-lg" data-go="prefs" autofocus>${s.phase === "done" ? "Continue" : "Keep going while I download"}</button>
    </div>
  </div>`;
}

/** "Almost done": what to allow, when to join, and how Lumi starts, on one screen. */
function prefs() {
  const os = ui.sys?.os ?? "linux";
  const mac = os === "macos";
  const win = os === "windows";
  const micState =
    ui.mic === "granted" ? `<span class="badge badge-green">Allowed</span>` : ui.mic === "denied" ? `<span class="badge">Not allowed yet</span>` : "";
  // Linux needs nothing allowed, so the section is left out there
  const perms = mac || win
    ? `<h2 class="section">Let me listen</h2>
    <ul class="perms">
      <li><span class="ico">${ICONS.mic}</span><div class="grow"><b>Microphone ${micState}</b>
        <p class="muted">${mac ? "macOS asks once. Choose Allow when it does." : "Make sure \u201cLet desktop apps access your microphone\u201d is on."}</p></div>
        ${mac ? `<button class="btn" data-act="mic">${ui.mic === "checking" ? "Checking\u2026" : ui.mic === "granted" ? "Allowed" : "Allow"}</button>` : `<button class="btn" data-act="open-mic">Open settings</button>`}
      </li>
      ${mac ? `<li><span class="ico">${ICONS.screen}</span><div class="grow"><b>Screen &amp; System Audio Recording</b>
        <p class="muted">Lets me notice meetings in your browser by their window title. I never record your screen.</p></div>
        <button class="btn" data-act="open-screen">Open settings</button></li>` : ""}
    </ul>`
    : "";
  const policy = POLICY_CARDS.find((c) => c.value === ui.policy) ?? POLICY_CARDS[0];
  return `<div class="page prefs">
    <p class="eyebrow">Almost done</p>
    <h1>A few choices, then you're set.</h1>
    <p class="muted lead">You can change any of this later in Settings.</p>
    ${perms}
    <h2 class="section">How I work</h2>
    <div class="group">
      <label class="row"><span class="grow"><b>When a meeting starts</b><small class="muted">${esc(policy.detail)}</small></span>
        <select name="policy" aria-label="When a meeting starts">${POLICY_CARDS.map((c) => `<option value="${c.value}" ${ui.policy === c.value ? "selected" : ""}>${esc(c.title)}</option>`).join("")}</select></label>
      <label class="row"><span class="grow"><b>Open Lumi when I log in</b><small class="muted">So I'm ready for your first meeting of the day.</small></span>
        <span class="switch"><input type="checkbox" name="login" ${ui.launchAtLogin ? "checked" : ""}/><span></span></span></label>
      <label class="row"><span class="grow"><b>Show me on the edge of the screen</b><small class="muted">Turn off to keep me in the ${mac ? "menu bar" : "tray"} only.</small></span>
        <span class="switch"><input type="checkbox" name="companion" ${ui.showCompanion ? "checked" : ""}/><span></span></span></label>
    </div>
    ${ui.setup.phase === "error" ? `<button class="dl-inline" data-go="download">${downloadLine()} <span class="link">See why</span></button>` : ""}
    ${ui.error ? `<p class="error">${esc(ui.error)}</p>` : ""}
    <div class="nav"><button class="btn btn-ghost" data-go="privacy">Back</button><button class="btn btn-primary btn-lg" data-act="finish" ${ui.busy ? "disabled" : ""} autofocus>Finish</button></div>
  </div>`;
}

let renderedStep: Step | null = null;

function render() {
  const fresh = renderedStep !== ui.step;
  renderedStep = ui.step;
  // the welcome is the sign-in screen ("Continue with ..."), then the calendar step
  const view = { welcome: () => welcomeView(mascotSvg("big"), welcome), calendar: calendarView, privacy, download: downloadView, prefs }[ui.step]();
  const scroll = app.querySelector(".content")?.scrollTop ?? 0;
  app.innerHTML = `<div class="shell ${ui.step} ${fresh ? "" : "settled"}">${rail()}<main class="content" data-step="${ui.step}">${view}</main></div>`;
  if (!fresh) app.querySelector(".content")!.scrollTop = scroll;
  setMascot(app.querySelector<HTMLElement>(".rail .lumi"), ui.setup.phase === "downloading" ? "thinking" : "idle");
  const big = app.querySelector<HTMLElement>(".hero-orb .lumi");
  setMascot(big, ui.step === "welcome" ? "asking" : "idle");
  renderMiniProgress();
  if (fresh) app.querySelector<HTMLElement>("[autofocus]:not([disabled])")?.focus({ preventScroll: true });
}

/** The download's progress under the steps, on every page but the download's own. */
function renderMiniProgress() {
  const el = app.querySelector<HTMLElement>(".mini-progress");
  if (!el) return;
  const phase = ui.setup.phase;
  const show = (phase === "downloading" || phase === "paused" || phase === "error" || phase === "done") && ui.step !== "download";
  el.hidden = !show;
  el.classList.toggle("bad", phase === "error");
  if (show) {
    const t = totals(ui.setup);
    const label = phase === "error" ? "Download stopped" : phase === "paused" ? "Download paused" : phase === "done" ? "Download complete" : "Downloading";
    el.innerHTML = `<span class="small"><span class="muted">${label}</span><span class="pct">${phase === "error" ? "See why" : `${t.percent}%`}</span></span><span class="bar thin"><i style="width:${phase === "done" ? 100 : t.percent}%"></i></span>`;
    el.setAttribute("aria-label", `${label}, ${t.percent}%. Show details.`);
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
  if (step === "privacy") void refreshStatus();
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

/** Start (or resume) the download. From "Get ready" the first run moves on at once: the download keeps going. */
async function install(profile?: "standard" | "light", moveOn = false) {
  ui.busy = true;
  ui.choosing = false;
  ui.error = "";
  render();
  try {
    await api("POST", "/api/setup/install", profile ? { profile } : {});
    dispatch({ type: "started" });
    const next: Step = moveOn ? "prefs" : ui.step;
    await call("onboarding_set_step", { step: next, profile: profile ?? ui.profile, setupStarted: true });
    ui.step = next;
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
      if (ui.setup.phase === "done" && ui.setup.profile === p) return go("prefs");
      return install(p, true);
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
      ui.choosing = true;
      await call("onboarding_set_step", { step: "privacy", setupStarted: false }).catch(() => {});
      return go("privacy");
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
    render();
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
    const saved = s.onboarding_step ? (OLD_STEPS[s.onboarding_step] ?? s.onboarding_step) : null;
    if (saved && STEPS.includes(saved as Step)) ui.step = saved as Step;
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
  const q = new URLSearchParams(location.search);
  const step = q.get("step");
  if (step) ui.step = (OLD_STEPS[step] ?? step) as Step;
  // ?dl=none: nothing downloaded yet (the first look at "Get ready"); ?os=windows|linux for the other systems
  const none = q.get("dl") === "none";
  const os = q.get("os") ?? "macos";
  const comps: SetupComponent[] = [
    { id: "llm", name: "", description: "", size_bytes: 2_497_000_000, downloaded_bytes: 1_120_000_000, status: "downloading" },
    { id: "whisper", name: "", description: "", size_bytes: 486_000_000, downloaded_bytes: 486_000_000, status: "ready" },
    { id: "embedding", name: "", description: "", size_bytes: 84_000_000, downloaded_bytes: 0, status: "queued" },
    { id: "voice", name: "", description: "", size_bytes: 63_500_000, downloaded_bytes: 63_500_000, status: "ready" },
    { id: "vad", name: "", description: "", size_bytes: 2_300_000, downloaded_bytes: 2_300_000, status: "ready" },
  ];
  if (none) for (const c of comps) Object.assign(c, { downloaded_bytes: 0, status: "missing" });
  setDemo((cmd, args) => {
    if (cmd === "system_info") return { os, arch: "aarch64", total_memory_bytes: 17_179_869_184, recommended_profile: "standard", version: "1.0.0" };
    if (cmd === "get_status") return { backend: { up: true } };
    if (cmd === "get_settings") return { onboarding_step: step, setup_profile: "standard", setup_started: false, companion: { join_policy: "ask" } };
    if (cmd === "api_request" && (args as { path: string }).path === "/api/setup/status")
      return { ready: false, profile: "standard", disk_free_bytes: 212_000_000_000, components: comps };
    return null;
  });
}

void start();
