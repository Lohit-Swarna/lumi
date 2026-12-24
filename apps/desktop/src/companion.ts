// The companion window: Lumi's orb on the edge of the screen, the "Hey, can I join in?" bubble,
// toasts and the compact panel. The window itself is sized and placed by the Rust side
// (companion/layout.rs) for each mode; this page only draws it.
import "../../../packages/ui/tokens.css";
import "./lib/base.css";
import "./lib/mascot.css";
import "./companion.css";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { answerHtml, citedSources, sourceLabel } from "./lib/answers";
import { formatElapsed, formatUntil } from "./lib/format";
import { mascotSvg, setLevel, setMascot } from "./lib/mascot";
import { policyLabel, policySummary } from "./lib/policy";
import { approvalChoices, approvalKey, approvalText, isDecision, toolKind } from "./lib/approval";
import { meetingLine, rejoinOffer, showOrbLeave, toastButtons } from "./lib/notices";
import { countdown, keyAction, meetingName, promptMenu, promptNotes, promptSubtitle, type PromptAction } from "./lib/prompt";
import { call, esc, inTauri, on } from "./lib/tauri";
import type { Answer, ApprovalDecision, Mode, Snapshot } from "./lib/types";
import { installDemo } from "./demo";

const stage = document.getElementById("stage")!;
let snap: Snapshot | null = null;
let skew = 0;
let menuOpen = false;
let pauseOpen = false;
let asking = false;
let approving = false;
let askError = "";
let lastKeys: Record<string, string> = {};

// ----------------------------------------------------------------------------- static layout
stage.innerHTML = `
  <div class="orb-wrap" data-act="orb" role="button" tabindex="0" aria-label="Lumi">${mascotSvg("orb")}</div>
  <button class="orb-leave" data-act="leave" hidden aria-label="Leave the meeting now" title="Leave now"></button>
  <section class="bubble" role="alertdialog" aria-live="assertive" aria-labelledby="bubble-title"></section>
  <section class="toast" role="status" aria-live="polite"></section>
  <section class="panel" role="dialog" aria-label="Lumi"></section>`;
const orbWrap = stage.querySelector<HTMLElement>(".orb-wrap")!;
const orb = stage.querySelector<HTMLElement>(".orb-wrap .lumi")!;
const bubble = stage.querySelector<HTMLElement>(".bubble")!;
const toastEl = stage.querySelector<HTMLElement>(".toast")!;
const panel = stage.querySelector<HTMLElement>(".panel")!;
const orbLeave = stage.querySelector<HTMLButtonElement>(".orb-leave")!;

const ICON = {
  video: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true"><rect x="2.5" y="5" width="10.5" height="10" rx="2.5" stroke="currentColor" stroke-width="1.6"/><path d="M13 9l4.5-2.6v7.2L13 11" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  chevron: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><path d="M5.5 8l4.5 4.5L14.5 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  close: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  gear: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="2.6" stroke="currentColor" stroke-width="1.6"/><path d="M10 2.5v2M10 15.5v2M17.5 10h-2M4.5 10h-2M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4M15.3 15.3l-1.4-1.4M6.1 6.1L4.7 4.7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  pause: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><rect x="5.5" y="4.5" width="3" height="11" rx="1.2" fill="currentColor"/><rect x="11.5" y="4.5" width="3" height="11" rx="1.2" fill="currentColor"/></svg>`,
  send: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><path d="M3.5 10h11M10.5 5.5L15 10l-4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  speaker: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><path d="M3.5 8h3l4-3.5v11L6.5 12h-3z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M13.5 7.5a3.5 3.5 0 010 5M15.5 5.5a6.5 6.5 0 010 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  muted: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><path d="M3.5 8h3l4-3.5v11L6.5 12h-3z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M13.5 8l4 4M17.5 8l-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  globe: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="7" stroke="currentColor" stroke-width="1.6"/><path d="M3 10h14M10 3c2 2.2 2.8 4.6 2.8 7s-.8 4.8-2.8 7c-2-2.2-2.8-4.6-2.8-7S8 5.2 10 3z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  page: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true"><path d="M5.5 2.5h6l3 3v11a1 1 0 01-1 1h-8a1 1 0 01-1-1v-13a1 1 0 011-1z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M7.5 9.5h5M7.5 12.5h5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  open: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true"><path d="M8 4.5H5.5a1 1 0 00-1 1v9a1 1 0 001 1h9a1 1 0 001-1V12M11 4.5h4.5V9M15.5 4.5L9 11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

// ----------------------------------------------------------------------------- rendering
function changed(key: string, value: unknown): boolean {
  const v = JSON.stringify(value);
  if (lastKeys[key] === v) return false;
  lastKeys[key] = v;
  return true;
}

function render() {
  if (!snap) return;
  const s = snap;
  stage.dataset.mode = s.mode;
  stage.dataset.side = s.side;
  document.documentElement.dataset.mode = s.mode;
  setMascot(orb, s.mascot, { recording: !!s.meeting?.recording });
  orbWrap.setAttribute("aria-label", `Lumi: ${s.status_text}`);
  orbWrap.title = `Lumi \u2014 ${s.status_text}`;
  orbLeave.hidden = !showOrbLeave(s);
  if (changed("bubble", [s.prompt?.detection.id, s.prompt?.detection.title, s.prompt?.detection.has_guests, s.companion.remind_consent, menuOpen, s.prompt ? null : s.approval?.id, s.approvals_waiting, approving])) {
    renderBubble();
    if (menuOpen) bubble.querySelector<HTMLButtonElement>(".menu button")?.focus();
  }
  if (changed("toast", [s.toast, s.meeting?.meeting_id])) renderToast();
  if (s.mode === "panel" && changed("panel", [s.status_text, s.meeting, s.answers, s.setup, s.paused_until, s.companion.join_policy, s.voice_muted, pauseOpen, asking, askError, s.backend_up, s.rejoin, s.update_ready, s.needs_screen_permission])) renderPanel();
  tick();
}

function renderApproval() {
  const a = snap?.approval;
  if (!a) {
    bubble.innerHTML = "";
    return;
  }
  const t = approvalText(a);
  const more = snap?.approvals_waiting ?? 0;
  const icon = toolKind(a.tool) === "web_search" ? ICON.globe : ICON.page;
  bubble.innerHTML = `
    <div class="bubble-card approval" data-tool="${esc(toolKind(a.tool))}">
      <div class="bubble-head">
        <span class="chip">${icon}${esc(t.chip)}</span>
        <span class="count" aria-hidden="true"></span>
      </div>
      <p class="lead">${esc(t.lead)}</p>
      ${t.quote ? `<p class="quote">\u201c${esc(t.quote)}\u201d</p>` : ""}
      <h2 id="bubble-title">${esc(t.ask)}</h2>
      <div class="choices">${approvalChoices(a.tool).map(
        (c, i) => `<button class="btn ${i === 0 ? "btn-primary" : c.decision === "deny" ? "btn-ghost" : ""}" data-act="approve" data-decision="${c.decision}" title="${esc(c.hint)}${c.decision === "deny" ? " (Esc)" : ""}" ${approving ? "disabled" : ""}>${esc(c.label)}</button>`,
      ).join("")}</div>
      ${more > 0 ? `<p class="more">${more} more waiting</p>` : ""}
      <div class="timer" aria-hidden="true"><i></i></div>
    </div>
    <span class="tail" aria-hidden="true"></span>`;
  bubble.setAttribute("aria-label", t.full);
}

function renderBubble() {
  const p = snap?.prompt;
  if (!p) {
    renderApproval();
    return;
  }
  const menu = promptMenu(p.app_label);
  const notes = promptNotes(p, !!snap?.companion.remind_consent);
  bubble.innerHTML = `
    <div class="bubble-card">
      <div class="bubble-head">
        <span class="chip">${ICON.video}${esc(p.app_label)}</span>
        <span class="count" aria-hidden="true"></span>
      </div>
      <h2 id="bubble-title">Hey, can I join in?</h2>
      <p class="sub">${esc(meetingName(p.detection.title, p.detection.url) || "I'll listen and take notes for you.")}</p>
      ${notes.map((n) => `<p class="note${n.startsWith("Outside") ? " guests" : ""}">${esc(n)}</p>`).join("")}
      <div class="actions">
        <button class="btn btn-primary" data-act="join" title="Join (Enter)">Join</button>
        <button class="btn" data-act="decline" title="Not now (Esc)">Not now</button>
        <button class="btn btn-icon btn-ghost more" data-act="menu" aria-haspopup="menu" aria-expanded="${menuOpen}" aria-label="More choices">${ICON.chevron}</button>
      </div>
      <div class="timer" aria-hidden="true"><i></i></div>
    </div>
    ${menuOpen ? `<div class="menu" role="menu">${menu.map((m, i) => `<button role="menuitem" data-menu="${i}">${esc(m.label)}</button>`).join("")}</div>` : ""}
    <span class="tail" aria-hidden="true"></span>`;
  bubble.setAttribute("aria-label", `Hey, can I join in? ${promptSubtitle(p)}${notes.length ? `. ${notes.join(". ")}` : ""}`);
}

function renderToast() {
  const t = snap?.toast;
  if (!t) {
    toastEl.innerHTML = "";
    return;
  }
  const m = snap?.meeting;
  const joined = (t.kind === "joined" || t.kind === "quiet") && m;
  const sub = joined ? (m!.mode === "listen_local" ? (m!.quiet ? "Listening quietly, notes only" : "Listening on this computer") : "Joined as a participant") : "";
  const buttons = toastButtons(t, !!m);
  toastEl.innerHTML = `
    <div class="toast-card ${esc(t.kind)}">
      <div class="toast-text"><b>${esc(t.text)}</b>${sub ? `<span>${sub}</span>` : ""}${
        joined && snap?.companion.remind_consent ? `<span class="hint">Remember to tell everyone I'm taking notes.</span>` : ""
      }</div>
      ${buttons.map((b) => `<button class="btn ${b.act === "leave" ? "btn-danger" : b.primary ? "btn-primary" : ""}" data-act="${b.act}">${esc(b.label)}</button>`).join("")}
      <button class="btn btn-icon btn-ghost" data-act="dismiss-toast" aria-label="Close">${ICON.close}</button>
    </div>`;
}

function answerItem(a: Answer): string {
  const src = citedSources(a);
  return `<li class="answer">
    ${a.question ? `<p class="q">${esc(a.question)}</p>` : ""}
    <p class="a">${answerHtml(a)}</p>
    ${src.length ? `<div class="sources">${src
      .slice(0, 4)
      .map((s) => `<button class="src" data-url="${esc(s.url ?? "")}" title="${esc(s.title ?? s.url ?? "")}"><sup>${s.index}</sup>${esc(sourceLabel(s))}</button>`)
      .join("")}</div>` : ""}
  </li>`;
}

function rejoinCard(s: Snapshot): string {
  const r = rejoinOffer(s);
  if (!r) return "";
  return `<div class="card status-card rejoin-card"><b>${esc(r.title)}</b><p class="muted">${esc(r.text)}</p>
    <button class="btn btn-primary" data-act="rejoin">Rejoin</button></div>`;
}

function extrasCard(s: Snapshot): string {
  const parts: string[] = [];
  if (s.needs_screen_permission) {
    parts.push(`<div class="card status-card"><b>Let Lumi hear the call</b><p class="muted small">To hear the other people in the call, Lumi needs the \u201cScreen & System Audio Recording\u201d permission. It never records your screen.</p>
      <button class="btn" data-act="screen-permission">Open System Settings</button></div>`);
  }
  if (s.update_ready) {
    parts.push(`<div class="card status-card"><b>Lumi ${esc(s.update_ready)} is ready</b><p class="muted small">Restart to finish updating. It takes a few seconds.</p>
      <button class="btn" data-act="restart-update"${s.meeting ? ` title="You're in a meeting: Lumi will leave it"` : ""}>Restart now</button></div>`);
  }
  return parts.join("");
}

function statusCard(s: Snapshot): string {
  const rejoin = rejoinCard(s);
  if (rejoin && s.backend_up) return rejoin;
  if (!s.backend_up) {
    return `<div class="card status-card"><b>${esc(s.status_text)}</b><p class="muted">${
      s.status === "starting" ? "Give me a moment, I'm getting ready." : "My engine isn't answering. Opening Lumi shows what's wrong."
    }</p>${s.status === "starting" ? "" : `<button class="btn" data-act="open">Open Lumi</button>`}</div>`;
  }
  if (s.setup.known && !s.setup.ready) {
    const pct = s.setup.percent ?? 0;
    return `<div class="card status-card"><b>${s.setup.active ? "Downloading what I need" : "Almost ready"}</b>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <p class="muted">${s.setup.active ? `${pct}% \u00b7 I'll be ready to join meetings soon.` : "Finish setup so I can join your meetings."}</p>
      ${s.setup.active ? "" : `<button class="btn" data-act="setup">Continue setup</button>`}</div>`;
  }
  if (s.status === "paused") {
    const until = s.companion.join_policy === "never"
      ? "I'm set to never join."
      : s.paused_indefinitely
        ? "Paused until you resume."
        : `Paused until ${esc(formatUntil(s.paused_until))}.`;
    return `<div class="card status-card"><b>I'm taking a break</b><p class="muted">${until}</p>
      ${s.companion.join_policy === "never" ? `<button class="btn" data-act="settings">Change</button>` : `<button class="btn" data-act="pause" data-kind="resume">Resume</button>`}</div>`;
  }
  return `<div class="card status-card"><b>Ready when you are</b><p class="muted">${esc(policySummary(s.companion))}</p>
    <p class="small muted">Joining: ${esc(policyLabel(s.companion.join_policy))} \u00b7 <button class="link" data-act="settings">Change</button></p></div>`;
}

function meetingCard(s: Snapshot): string {
  const m = s.meeting!;
  return `<div class="card meeting-card">
    <div class="meeting-top">
      <span class="chip">${ICON.video}${esc(m.app_label)}</span>
      ${m.recording ? `<span class="rec"><i></i>${m.connected ? "Listening" : "Reconnecting"}</span>` : `<span class="rec off">${m.quiet ? "Quiet" : "Joined"}</span>`}
    </div>
    <b class="meeting-title">${esc(m.title)}</b>
    <p class="muted small"><span class="elapsed">${formatElapsed(Date.now() + skew - m.started_ms)}</span> \u00b7 ${esc(meetingLine(m))}</p>
    ${m.warning ? `<p class="warn small">${esc(m.warning)}</p>` : ""}
    <div class="meeting-actions">
      <button class="btn btn-danger" data-act="leave">Leave</button>
      <button class="btn btn-ghost" data-act="meeting-page" title="Notes, action items and docs of this meeting">${ICON.page}Meeting page</button>
      <button class="btn btn-ghost" data-act="mute" aria-pressed="${s.voice_muted}" aria-label="${s.voice_muted ? "Voice off" : "Voice on"}" title="${s.voice_muted ? "Voice off: spoken answers are muted" : "Voice on"}">${s.voice_muted ? ICON.muted : ICON.speaker}</button>
    </div>
  </div>`;
}

/** Status line; pause times in the user's own clock format. */
function statusText(s: Snapshot): string {
  if (s.status === "paused" && s.paused_until && !s.paused_indefinitely && s.companion.join_policy !== "never") {
    return `Paused until ${formatUntil(s.paused_until)}`;
  }
  return s.status_text;
}

function renderPanel() {
  const s = snap!;
  const answers = s.answers ?? [];
  panel.innerHTML = `
    <div class="panel-card">
      <header class="panel-head">
        ${mascotSvg("mini")}
        <div class="who"><b>Lumi</b><span class="muted small">${esc(statusText(s))}</span></div>
        <button class="btn btn-icon btn-ghost" data-act="pause-menu" aria-label="Pause" aria-expanded="${pauseOpen}">${ICON.pause}</button>
        <button class="btn btn-icon btn-ghost" data-act="settings" aria-label="Settings">${ICON.gear}</button>
        <button class="btn btn-icon btn-ghost" data-act="close" aria-label="Close">${ICON.close}</button>
      </header>
      ${pauseOpen ? `<div class="menu pause-menu" role="menu">
        <button role="menuitem" data-act="pause" data-kind="hour">Pause for 1 hour</button>
        <button role="menuitem" data-act="pause" data-kind="tomorrow">Pause until tomorrow</button>
        <button role="menuitem" data-act="pause" data-kind="indefinite">Pause until I resume</button>
        ${s.status === "paused" && s.companion.join_policy !== "never" ? `<button role="menuitem" data-act="pause" data-kind="resume">Resume now</button>` : ""}
      </div>` : ""}
      <div class="panel-body">
        ${s.meeting ? meetingCard(s) : statusCard(s)}
        ${extrasCard(s)}
        <div class="answers-head"><span>${s.meeting ? "Latest answers" : "Answers"}</span></div>
        ${answers.length ? `<ul class="answers">${answers.map(answerItem).join("")}</ul>` : `<p class="empty muted small">${
          s.meeting ? "Questions asked in the meeting show up here, with their sources." : "Ask me anything. I'll look it up and cite my sources."
        }</p>`}
      </div>
      <form class="ask" data-form="ask">
        <input name="q" placeholder="${s.meeting ? "Ask about this meeting\u2026" : "Ask Lumi\u2026"}" autocomplete="off" ${asking || !s.backend_up ? "disabled" : ""} aria-label="Ask Lumi"/>
        <button class="btn btn-primary btn-icon" aria-label="Ask" ${asking || !s.backend_up ? "disabled" : ""}>${asking ? `<span class="spinner"></span>` : ICON.send}</button>
      </form>
      ${askError ? `<p class="ask-error small">${esc(askError)}</p>` : ""}
      <footer class="panel-foot"><button class="link" data-act="open">${ICON.open} Open Lumi</button><button class="link" data-act="ask-page">Ask your meetings</button></footer>
    </div>`;
  setMascot(panel.querySelector<HTMLElement>(".lumi.mini"), s.mascot, { recording: !!s.meeting?.recording });
}

/** Countdown bar and meeting clock, every 250 ms without re-rendering. */
function tick() {
  if (!snap) return;
  const p = snap.prompt ?? snap.approval;
  if (p && snap.mode === "prompt") {
    const c = countdown(p, Date.now(), skew);
    const bar = bubble.querySelector<HTMLElement>(".timer > i");
    if (bar) bar.style.transform = `scaleX(${c.fraction})`;
    const count = bubble.querySelector<HTMLElement>(".count");
    if (count) count.textContent = c.secondsLeft > 0 ? `${c.secondsLeft}s` : "";
  }
  const m = snap.meeting;
  if (m) {
    const el = panel.querySelector<HTMLElement>(".elapsed");
    if (el) el.textContent = formatElapsed(Date.now() + skew - m.started_ms);
  }
}
window.setInterval(tick, 250);

// ----------------------------------------------------------------------------- actions
async function setMode(mode: Mode) {
  await call("companion_set_mode", { mode });
}

async function answerApproval(decision: ApprovalDecision) {
  const a = snap?.approval;
  if (!a || approving) return;
  approving = true;
  render();
  try {
    await call("companion_tool_approval", { id: a.id, decision });
  } catch (e) {
    console.warn(e);
  } finally {
    approving = false;
    lastKeys.bubble = "";
    render();
  }
}

async function doPromptAction(a: PromptAction) {
  const p = snap?.prompt;
  if (!p) return;
  menuOpen = false;
  const args: Record<string, unknown> = { id: p.detection.id, action: a.action };
  if (a.action === "snooze") args.snoozeMinutes = a.snooze_minutes;
  try {
    await call("companion_respond", args);
  } catch (e) {
    console.warn(e);
  }
}

stage.addEventListener("click", async (ev) => {
  const t = ev.target as HTMLElement;
  const menuItem = t.closest<HTMLElement>("[data-menu]");
  if (menuItem && snap?.prompt) {
    const item = promptMenu(snap.prompt.app_label)[Number(menuItem.dataset.menu)];
    if (item) await doPromptAction(item.action);
    return;
  }
  const src = t.closest<HTMLElement>(".src");
  if (src?.dataset.url) {
    await call("open_external", { url: src.dataset.url }).catch(() => {});
    return;
  }
  const el = t.closest<HTMLElement>("[data-act]");
  if (!el) {
    if (menuOpen || pauseOpen) {
      menuOpen = false;
      pauseOpen = false;
      render();
    }
    return;
  }
  switch (el.dataset.act) {
    case "orb":
      return; // handled by the pointer logic (click vs drag)
    case "join":
      return doPromptAction({ kind: "respond", action: "join" });
    case "decline":
      return doPromptAction({ kind: "respond", action: "decline" });
    case "approve":
      if (isDecision(el.dataset.decision)) return answerApproval(el.dataset.decision);
      return;
    case "meeting-page":
      await setMode("idle");
      return call("open_dashboard_page", { page: "meeting" }).catch((e) => {
        askError = String(e).replace(/^Error:\s*/, "");
        render();
      });
    case "ask-page":
      await setMode("idle");
      return call("open_dashboard_page", { page: "ask" }).catch(() => {});
    case "menu":
      menuOpen = !menuOpen;
      lastKeys.bubble = "";
      return render();
    case "leave":
      return call("companion_leave");
    case "rejoin":
      return call("companion_rejoin").catch((e) => {
        askError = String(e).replace(/^Error:\s*/, "");
        render();
      });
    case "screen-permission":
      return call("companion_screen_permission").catch(() => {});
    case "restart-update":
      return call("update_restart").catch((e) => {
        askError = String(e).replace(/^Error:\s*/, "");
        render();
      });
    case "dismiss-toast":
      return call("companion_dismiss_toast");
    case "close":
      pauseOpen = false;
      return setMode("idle");
    case "pause-menu":
      pauseOpen = !pauseOpen;
      return render();
    case "pause":
      pauseOpen = false;
      render();
      return call("companion_pause", { kind: el.dataset.kind }).catch((e) => {
        askError = String(e);
        render();
      });
    case "settings":
      await setMode("idle");
      return call("open_settings", { section: "joining" });
    case "open":
      await setMode("idle");
      return call("open_lumi_window");
    case "setup":
      return call("show_onboarding_window");
    case "mute":
      return call("set_voice_muted", { muted: !snap?.voice_muted });
  }
});

stage.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  const input = form.querySelector<HTMLInputElement>("input[name=q]");
  const q = input?.value.trim() ?? "";
  if (!q) return;
  asking = true;
  askError = "";
  render();
  try {
    await call("companion_ask", { question: q });
    if (input) input.value = "";
  } catch (e) {
    askError = String(e).replace(/^Error:\s*/, "");
  } finally {
    asking = false;
    lastKeys.panel = "";
    render();
    panel.querySelector<HTMLInputElement>("input[name=q]")?.focus();
  }
});

document.addEventListener("keydown", (ev) => {
  if (snap?.mode === "prompt" && snap.prompt) {
    if (menuOpen && ev.key === "Escape") {
      menuOpen = false;
      render();
      return;
    }
    const target = ev.target as HTMLElement;
    // Enter on a focused button activates that button instead
    if (ev.key === "Enter" && target.tagName === "BUTTON") return;
    const a = keyAction(ev.key);
    if (a) {
      ev.preventDefault();
      void doPromptAction(a);
    }
  } else if (snap?.mode === "prompt" && snap.approval) {
    const d = approvalKey(ev.key);
    if (d) {
      ev.preventDefault();
      void answerApproval(d);
    }
  } else if (snap?.mode === "panel" && ev.key === "Escape") {
    if (pauseOpen) {
      pauseOpen = false;
      render();
    } else void setMode("idle");
  } else if (snap?.mode === "toast" && ev.key === "Escape") {
    void call("companion_dismiss_toast");
  }
});

// Orb: click opens the panel, a drag moves the window (snapped to an edge by the app).
let down: { x: number; y: number; dragging: boolean } | null = null;
orbWrap.addEventListener("pointerdown", (ev) => {
  if (ev.button !== 0) return;
  down = { x: ev.screenX, y: ev.screenY, dragging: false };
});
orbWrap.addEventListener("pointermove", async (ev) => {
  if (!down || down.dragging) return;
  if (Math.hypot(ev.screenX - down.x, ev.screenY - down.y) > 4) {
    down.dragging = true;
    if (inTauri) {
      await call("companion_drag_start");
      await getCurrentWindow().startDragging();
    }
  }
});
orbWrap.addEventListener("pointerup", async () => {
  const d = down;
  down = null;
  if (!d) return;
  if (d.dragging) {
    await call("companion_drag_end").catch(() => {});
    return;
  }
  if (!snap) return;
  if (snap.mode === "prompt") {
    bubble.querySelector<HTMLButtonElement>("[data-act=join], [data-act=approve]")?.focus();
    return;
  }
  await setMode(snap.mode === "panel" ? "idle" : "panel");
});
orbWrap.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" || ev.key === " ") {
    ev.preventDefault();
    void setMode(snap?.mode === "panel" ? "idle" : "panel");
  }
});
document.addEventListener("contextmenu", (ev) => {
  ev.preventDefault();
  void call("companion_context_menu").catch(() => {});
});

// ----------------------------------------------------------------------------- wiring
function accept(s: Snapshot) {
  const modeChanged = snap?.mode !== s.mode;
  snap = s;
  skew = s.now_ms - Date.now();
  if (s.mode !== "prompt") menuOpen = false;
  if (s.mode !== "panel") pauseOpen = false;
  if (modeChanged) lastKeys = {};
  render();
  if (modeChanged && s.mode === "panel") {
    panel.querySelector<HTMLInputElement>("input[name=q]")?.focus({ preventScroll: true });
  }
}

async function start() {
  if (!inTauri) installDemo();
  await on<Snapshot>("lumi://companion", accept);
  await on<{ level: number }>("lumi://level", (p) => {
    setLevel(orb, p.level);
    setLevel(panel.querySelector<HTMLElement>(".lumi.mini"), p.level);
  });
  accept(await call<Snapshot>("companion_state"));
}
void start();
