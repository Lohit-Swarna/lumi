// Main window: Lumi's status and settings. "Open Lumi" shows the dashboard (served by the engine)
// in this window; the shell comes back for settings or when the engine is not available.
import "../../../packages/ui/tokens.css";
import "./lib/base.css";
import "./lib/mascot.css";
import "./shell.css";
import { formatBytes } from "./lib/format";
import { mascotSvg, setMascot } from "./lib/mascot";
import { APP_POLICY_OPTIONS, APP_ROWS, JOIN_MODES, POLICY_CARDS, appPatch, effectivePolicy, parseIcsUrls, policyLabel } from "./lib/policy";
import { componentLabel, PROFILE_INFO, statusLabel } from "./lib/setup";
import {
  GUEST_MODES,
  WEB_SEARCH_OPTIONS,
  calendarEvents,
  eventChoiceOptions,
  eventChoicePath,
  formatEventTime,
  isEventChoice,
  meetingSettings,
  parseDomains,
  parseNames,
  patches,
  type CalendarEvent,
  type GuestMode,
  type MeetingSettings,
  type WebSearch,
} from "./lib/meetings";
const BUNDLED_MAX = 1_000_000;
import { SECTIONS, dotClass, headline, overall, parseRoute, type Route, type ServicesStatus } from "./lib/shell";
import { accountSection, loadAccountSection, onAccountSettingsChange, onAccountSettingsClick, watchAccountSection } from "./account/settings";
import { api, call, esc, on } from "./lib/tauri";
import type { AppKey, AppPolicy, CompanionSettings, JoinMode, JoinPolicy, SetupStatus, Snapshot, SystemInfo, TeamServer, UpdateInfo } from "./lib/types";
import { normalizeTeamAddress, teamServerProblem, teamServerSummary, updateLine } from "./lib/notices";

interface DesktopSettings {
  backend_mode: "sidecar" | "docker" | "external";
  llm_runtime: "builtin" | "ollama";
  search_backend: "builtin" | "searxng";
  backend_port: number;
  external_backend_url: string;
  api_token: string | null;
  ollama_url: string;
  ollama_model: string;
  searxng_url: string;
  data_dir: string | null;
  docker_compose_dir: string | null;
  start_services_on_launch: boolean;
  manage_ollama: boolean;
  autostart: boolean;
  input_device: string | null;
  output_device: string | null;
  capture_system_audio: boolean;
  voice_muted: boolean;
  extra_env: Record<string, string>;
  onboarding_done: boolean;
  companion: CompanionSettings;
  /** v4: "Use a team server" (null = this computer) */
  team_server: TeamServer | null;
  /** v4: check for updates on start and daily */
  auto_update: boolean;
  [k: string]: unknown;
}
interface AudioDevices { host: string; inputs: { name: string; is_default: boolean; label: string | null }[]; warning: string | null }
interface Paths { settings_file: string; data_dir: string; log_dir: string; llama_server: string | null; piper: string | null }
interface Licence { name: string; what: string; licence: string; url: string }

const app = document.getElementById("app")!;
const ui = {
  route: parseRoute(location.hash) as Route,
  status: null as ServicesStatus | null,
  snap: null as Snapshot | null,
  settings: null as DesktopSettings | null,
  comp: null as CompanionSettings | null,
  audio: null as AudioDevices | null,
  paths: null as Paths | null,
  setup: null as SetupStatus | null,
  sys: null as SystemInfo | null,
  licences: null as Licence[] | null,
  about: null as { components: { technical_name?: string; license?: string; homepage?: string }[] } | null,
  calendar: null as CalendarEvent[] | null,
  update: null as UpdateInfo | null,
  checkingUpdate: false,
  meetingSettings: null as MeetingSettings | null,
  message: "",
  error: "",
  saving: false,
};

function flash() {
  if (ui.error) return `<div class="flash flash-error" role="alert">${esc(ui.error)}</div>`;
  if (ui.message) return `<div class="flash" role="status">${esc(ui.message)}</div>`;
  return "";
}

async function act(fn: () => Promise<unknown>, ok = "") {
  ui.error = "";
  ui.message = "";
  try {
    const r = await fn();
    ui.message = ok || (typeof r === "string" ? r : "");
  } catch (e) {
    ui.error = String(e).replace(/^Error:\s*/, "");
  }
  render();
}

// ------------------------------------------------------------------------------- views
function top() {
  const settingsActive = ui.route.view === "settings";
  return `<header class="top">
    <div class="brand">${mascotSvg("brand")}<span>Lumi</span></div>
    <nav>
      <a href="#/status" class="tab ${!settingsActive ? "active" : ""}">Status</a>
      <a href="#/settings/general" class="tab ${settingsActive ? "active" : ""}">Settings</a>
    </nav>
    <button class="btn btn-primary" data-act="dashboard" ${ui.status?.backend.up ? "" : "disabled"}>Open dashboard</button>
  </header>`;
}

function statusView() {
  const s = ui.status;
  const o = overall(s);
  const h = headline(s, ui.setup ? ui.setup.ready : null);
  const snap = ui.snap;
  const pct = snap?.setup.percent;
  return `
  <section class="hero hero-${o}">
    <div class="hero-orb">${mascotSvg("status-orb")}</div>
    <div class="hero-text">
      <div class="eyebrow"><span class="${dotClass(o)}"></span>${esc(snap?.status_text ?? "")}</div>
      <h1>${esc(h.title)}</h1>
      <p>${esc(h.detail)}</p>
    </div>
    <div class="hero-actions">
      ${o === "stopped" ? `<button class="btn btn-primary" data-act="start">Start</button>` : ""}
      ${o !== "stopped" ? `<button class="btn" data-act="restart">Restart</button>` : ""}
    </div>
  </section>
  ${flash()}
  <section class="grid">
    <article class="card">
      <h2>Meetings</h2>
      <p class="muted">${snap?.meeting ? `In ${esc(snap.meeting.app_label)}: ${esc(snap.meeting.title)}` : esc(snap ? (snap.status === "paused" ? snap.status_text : "No meeting right now.") : "")}</p>
      <p class="small muted">Joining: <b>${esc(policyLabel(ui.comp?.join_policy ?? "ask"))}</b> \u00b7 <a href="#/settings/joining">Change</a></p>
      <div class="row-actions">
        ${snap?.meeting ? `<button class="btn" data-act="meeting-page">Open meeting page</button>` : ""}
        <button class="btn" data-act="ask-page" ${ui.status?.backend.up ? "" : "disabled"}>Ask your meetings</button>
        ${snap && !snap.companion.show_companion ? `<button class="btn" data-act="show-companion">Show Lumi on screen</button>` : ""}
      </div>
    </article>
    <article class="card">
      <h2>Setup</h2>
      ${snap?.setup.known ? (snap.setup.ready
        ? `<p class="muted">Everything Lumi needs is downloaded${ui.setup ? ` (${esc(PROFILE_INFO[ui.setup.profile]?.title ?? "")})` : ""}.</p>`
        : `<p class="muted">${snap.setup.active ? `Downloading \u00b7 ${pct ?? 0}%` : "Not finished."}</p><div class="bar"><i style="width:${pct ?? 0}%"></i></div>
           <div class="row-actions"><button class="btn" data-act="onboarding">Continue setup</button></div>`)
        : `<p class="muted">Waiting for the engine.</p>`}
      <p class="small muted"><a href="#/settings/models">Manage</a></p>
    </article>
  </section>`;
}

function sectionNav(active: string) {
  return `<nav class="side">${SECTIONS.map((s) => `<a href="#/settings/${s.id}" class="${s.id === active ? "active" : ""}">${s.label}</a>`).join("")}</nav>`;
}

function toggle(name: string, label: string, hint: string, checked: boolean, disabled = false) {
  return `<label class="toggle"><span><b>${label}</b>${hint ? `<small>${hint}</small>` : ""}</span>
    <span class="switch"><input type="checkbox" data-toggle="${name}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""}/><span></span></span></label>`;
}

function general() {
  const c = ui.comp;
  const s = ui.settings;
  return `<h1>General</h1>
    <div class="group">
      ${toggle("show_companion", "Show Lumi on the edge of the screen", "Drag the orb to move it. When hidden, Lumi stays in the menu bar or tray.", c?.show_companion ?? true)}
      ${toggle("launch_at_login", "Open Lumi when I log in", "Lumi starts in the background, ready for your first meeting.", c?.launch_at_login ?? s?.autostart ?? true)}
      ${toggle("voice_muted", "Mute Lumi's voice", "Answers are shown, not spoken, when Lumi listens on this computer.", s?.voice_muted ?? false)}
    </div>
    <p class="small muted"><button class="link" data-act="onboarding">Show the welcome again</button></p>`;
}

function joining() {
  const c = ui.comp;
  if (!c) return `<h1>Joining</h1><p class="muted">Loading\u2026</p>`;
  const disabled = !ui.status?.backend.up;
  return `<h1>Joining</h1>
    <p class="muted lead">What Lumi does when you join a meeting.</p>
    ${disabled ? `<p class="flash">Lumi's engine is not running; changes can't be saved right now.</p>` : ""}
    <h2>Permission</h2>
    <div class="cards">${POLICY_CARDS.map(
      (p) => `<label class="rcard"><input type="radio" name="join_policy" value="${p.value}" ${c.join_policy === p.value ? "checked" : ""} ${disabled ? "disabled" : ""}/>
        <span class="dot"></span><span><b>${esc(p.title)}${p.value === "ask" ? ` <span class="badge">Default</span>` : ""}</b><small>${esc(p.detail)}</small></span></label>`,
    ).join("")}</div>

    <h2>Per app</h2>
    <div class="table">${APP_ROWS.map((r) => {
      const v = (c.apps?.[r.key] ?? "inherit") as AppPolicy;
      return `<div class="trow"><span>${r.label}</span>
        <span class="muted small">${v === "inherit" ? policyLabel(effectivePolicy(c, r.key)) : ""}</span>
        <select data-app="${r.key}" ${disabled ? "disabled" : ""} aria-label="${r.label}">${APP_POLICY_OPTIONS.map((o) => `<option value="${o.value}" ${o.value === v ? "selected" : ""}>${o.label}</option>`).join("")}</select></div>`;
    }).join("")}</div>

    <h2>How Lumi joins</h2>
    <div class="cards">${JOIN_MODES.map(
      (m) => `<label class="rcard"><input type="radio" name="join_mode" value="${m.value}" ${c.join_mode === m.value ? "checked" : ""} ${disabled ? "disabled" : ""}/>
        <span class="dot"></span><span><b>${m.title}${m.value === "auto" ? ` <span class="badge">Default</span>` : ""}</b><small>${m.detail}</small><small class="note">${m.note}</small></span></label>`,
    ).join("")}</div>

    <h2>Calendars</h2>
    <p class="muted small">Paste the private calendar links (ICS) of your calendars, one per line. With \u201cJoin meetings on my calendar\u201d, Lumi joins those meetings without asking. Links stay on this computer.</p>
    <textarea data-field="calendar_ics_urls" spellcheck="false" placeholder="https://calendar.google.com/calendar/ical/\u2026/basic.ics" ${disabled ? "disabled" : ""}>${esc((c.calendar_ics_urls ?? []).join("\n"))}</textarea>
    <div class="row-actions"><button class="btn" data-act="save-calendars" ${disabled ? "disabled" : ""}>Save calendars</button></div>

    <h2>Asking</h2>
    <div class="group">
      <label class="toggle"><span><b>Ask for</b><small>After this, the question quietly counts as \u201cNot now\u201d.</small></span>
        <select data-field="ask_timeout_s" ${disabled ? "disabled" : ""}>${[20, 30, 45, 60, 90, 120].map((n) => `<option value="${n}" ${c.ask_timeout_s === n ? "selected" : ""}>${n} seconds</option>`).join("")}</select></label>
      ${toggle("remind_consent", "Remind me to tell people Lumi is taking notes", "Recording laws differ: let everyone in the call know.", c.remind_consent, disabled)}
    </div>
    ${flash()}`;
}

function meetings() {
  const ms = ui.meetingSettings;
  const disabled = !ui.status?.backend.up;
  if (!ms) return `<h1>Meetings</h1><p class="muted">${disabled ? "Start Lumi's engine to change these." : "Loading\u2026"}</p>`;
  const policy = ui.comp?.join_policy ?? "ask";
  const events = ui.calendar ?? [];
  const options = eventChoiceOptions(policy);
  const upcoming = events.length
    ? `<div class="table">${events
        .map(
          (e) => `<div class="trow"><span><b>${esc(e.title)}</b><br><small class="muted">${esc(formatEventTime(e.start))}${e.has_guests ? ` \u00b7 <span class="warn">Outside guests</span>` : ""}</small></span>
        <span></span>
        <select data-event="${esc(e.key)}" aria-label="${esc(`What Lumi does for ${e.title}`)}" ${disabled ? "disabled" : ""}>${options
          .map((o) => `<option value="${o.value}" ${o.value === e.lumi ? "selected" : ""}>${esc(o.label)}</option>`)
          .join("")}</select></div>`,
        )
        .join("")}</div>`
    : `<p class="muted small">${
        (ui.comp?.calendar_ics_urls ?? []).length
          ? "No meetings with a call link coming up."
          : `Add your calendar links under <a href="#/settings/joining">Joining</a> to see your upcoming meetings here.`
      }</p>`;
  return `<h1>Meetings</h1>
    <p class="muted lead">What Lumi does in your meetings, and who it answers.</p>
    ${disabled ? `<p class="flash">Lumi's engine is not running; changes can't be saved right now.</p>` : ""}
    <h2>Upcoming meetings</h2>
    <p class="muted small">Pick what Lumi does for each meeting on your calendar.</p>
    ${upcoming}

    <h2>Outside guests</h2>
    <p class="muted small">Someone counts as an outside guest when their name isn't on your team list, or their calendar email isn't at one of your team's domains. With no team list, nobody does.</p>
    <div class="cards">${GUEST_MODES.map(
      (g) => `<label class="rcard"><input type="radio" name="guest_mode" value="${g.value}" ${ms.guests.mode === g.value ? "checked" : ""} ${disabled ? "disabled" : ""}/>
        <span class="dot"></span><span><b>${esc(g.title)}${g.value === "notes_only" ? ` <span class="badge">Default</span>` : ""}</b><small>${esc(g.detail)}</small></span></label>`,
    ).join("")}</div>
    <label class="field"><span>Team email domains<small>For example acme.com. Separate them with commas.</small></span>
      <input data-field="team_domains" spellcheck="false" value="${esc(ms.guests.team_domains.join(", "))}" placeholder="acme.com" ${disabled ? "disabled" : ""}/></label>
    <label class="field"><span>Team members<small>One name per line, as they appear in calls.</small></span>
      <textarea data-field="team_names" spellcheck="false" placeholder="Priya Shah" ${disabled ? "disabled" : ""}>${esc(ms.guests.team_names.join("\n"))}</textarea></label>
    <div class="row-actions"><button class="btn" data-act="save-team" ${disabled ? "disabled" : ""}>Save team</button></div>

    <h2>Tools</h2>
    <div class="group">
      <label class="toggle"><span><b>Web search</b><small>${esc(WEB_SEARCH_OPTIONS.find((o) => o.value === ms.web_search)?.detail ?? "")}</small></span>
        <select data-field="web_search" ${disabled ? "disabled" : ""}>${WEB_SEARCH_OPTIONS.map((o) => `<option value="${o.value}" ${o.value === ms.web_search ? "selected" : ""}>${o.label}</option>`).join("")}</select></label>
    </div>

    <h2>Answers</h2>
    <div class="group">
      ${toggle("voice_replies", "Also speak answers out loud", "Lumi answers in writing, in the meeting chat and in your apps. Turn this on to hear answers too.", ms.voice_replies, disabled)}
    </div>
    ${flash()}`;
}

function audio() {
  const a = ui.audio;
  const s = ui.settings;
  const mac = ui.sys?.os === "macos";
  return `<h1>Audio</h1>
    <div class="group">
      <label class="toggle"><span><b>Microphone</b><small>${esc(a?.warning ?? "Used when Lumi listens on this computer.")}</small></span>
        <select data-audio="input"><option value="">System default</option>${(a?.inputs ?? [])
          .map((d) => `<option value="${esc(d.name)}" ${s?.input_device === d.name ? "selected" : ""}>${esc(d.label ?? d.name)}${d.is_default ? " (default)" : ""}</option>`)
          .join("")}</select></label>
      ${toggle("capture_system_audio", "Also listen to what I hear", mac ? "Coming soon on Mac. Today Lumi listens through the microphone." : "Lumi hears the other people through your speakers or headphones.", (s?.capture_system_audio ?? true) && !mac, mac)}
    </div>
    ${flash()}`;
}

function models() {
  const st = ui.setup;
  if (!st) return `<h1>Setup</h1><p class="muted">${ui.status?.backend.up ? "Loading\u2026" : "Start Lumi's engine to see what's downloaded."}</p>`;
  const other = st.profile === "standard" ? "light" : "standard";
  return `<h1>Setup</h1>
    <p class="muted lead">${esc(PROFILE_INFO[st.profile].title)}: ${esc(PROFILE_INFO[st.profile].detail)} ${formatBytes(st.disk_free_bytes)} free on this disk.</p>
    <div class="table">${st.components.filter((c) => !(c.status === "ready" && c.size_bytes < BUNDLED_MAX)).map((c) => {
      const l = componentLabel(c.id);
      return `<div class="trow"><span><b>${l.name}</b><br><small class="muted">${l.detail}</small></span><span class="muted small">${formatBytes(c.size_bytes)}</span><span class="pill ${c.status}">${statusLabel(c)}</span></div>`;
    }).join("")}</div>
    <div class="row-actions">
      ${st.ready ? "" : `<button class="btn btn-primary" data-act="install">Download now</button>`}
      <button class="btn" data-act="switch-profile" data-profile="${other}">Switch to ${PROFILE_INFO[other].title}</button>
    </div>
    <p class="small muted">${esc(PROFILE_INFO[other].title)}: ${esc(PROFILE_INFO[other].size)}, ${esc(PROFILE_INFO[other].memory.charAt(0).toLowerCase() + PROFILE_INFO[other].memory.slice(1))}.</p>
    ${flash()}`;
}

function advanced() {
  const s = ui.settings;
  if (!s) return `<h1>Advanced</h1>`;
  const field = (name: string, label: string, value: string, hint = "") =>
    `<label class="field"><span>${label}${hint ? `<small>${hint}</small>` : ""}</span><input name="${name}" value="${esc(value)}" spellcheck="false"/></label>`;
  const team = s.team_server;
  return `<h1>Advanced</h1>
    <p class="muted lead">Most people never need these. Changes restart Lumi's engine.</p>
    <form id="team-server" class="stack card">
      <h2>Use a team server</h2>
      <p class="muted small">${esc(teamServerSummary(team))} Only turn this on if your IT team gave you an address and an access code.</p>
      ${field("team_url", "Address", team?.url ?? "", "For example lumi.yourcompany.com")}
      <label class="field"><span>Access code<small>From your IT team</small></span><input name="team_token" type="password" value="${esc(team?.token ?? "")}" spellcheck="false" autocomplete="off"/></label>
      <div class="row-actions">
        <button class="btn btn-primary" type="submit">${team ? "Save" : "Use this team server"}</button>
        ${team ? `<button class="btn" type="button" data-act="team-off">Run Lumi on this computer again</button>` : ""}
      </div>
    </form>
    ${team ? "" : `<form id="advanced" class="stack">`}
    ${team ? `<form id="advanced" class="stack" hidden>` : ""}
      <h2>Language model</h2>
      <div class="cards two">
        <label class="rcard"><input type="radio" name="llm_runtime" value="builtin" ${s.llm_runtime === "builtin" ? "checked" : ""}/><span class="dot"></span><span><b>Built in</b><small>Runs inside Lumi. Nothing else to install.</small></span></label>
        <label class="rcard"><input type="radio" name="llm_runtime" value="ollama" ${s.llm_runtime === "ollama" ? "checked" : ""}/><span class="dot"></span><span><b>Use my own server</b><small>A language-model server you run yourself, on this computer or your network. The docs list the compatible ones.</small></span></label>
      </div>
      ${s.llm_runtime === "ollama" ? `${field("ollama_url", "Server URL", s.ollama_url)}${field("ollama_model", "Model", s.ollama_model)}` : ""}
      <h2>Web search</h2>
      <div class="cards two">
        <label class="rcard"><input type="radio" name="search_backend" value="builtin" ${s.search_backend === "builtin" ? "checked" : ""}/><span class="dot"></span><span><b>Built in</b><small>Public sources, no account.</small></span></label>
        <label class="rcard"><input type="radio" name="search_backend" value="searxng" ${s.search_backend === "searxng" ? "checked" : ""}/><span class="dot"></span><span><b>My own search server</b><small>A self-hosted search server. See the docs.</small></span></label>
      </div>
      ${s.search_backend === "searxng" ? field("searxng_url", "Search server URL", s.searxng_url) : ""}
      <h2>Engine</h2>
      <label class="field"><span>Run Lumi's engine</span><select name="backend_mode">
        <option value="sidecar" ${s.backend_mode === "sidecar" ? "selected" : ""}>Inside the app (default)</option>
        <option value="external" ${s.backend_mode === "external" ? "selected" : ""}>On another computer or server</option>
        <option value="docker" ${s.backend_mode === "docker" ? "selected" : ""}>With Docker, from a checkout</option></select></label>
      ${s.backend_mode === "external" ? field("external_backend_url", "Server URL", s.external_backend_url) + field("api_token", "Access token", s.api_token ?? "", "Only if the server asks for one") : ""}
      ${s.backend_mode === "docker" ? field("docker_compose_dir", "Checkout folder", s.docker_compose_dir ?? "", "The folder with docker-compose.yml") : ""}
      ${s.backend_mode !== "external" ? field("backend_port", "Port", String(s.backend_port)) : ""}
      ${field("data_dir", "Data folder", s.data_dir ?? "", ui.paths ? `Default: ${esc(ui.paths.data_dir)}` : "")}
      <div class="row-actions">
        <button class="btn btn-primary" type="submit">Save</button>
        <button class="btn" type="button" data-act="open-data">Open data folder</button>
        <button class="btn" type="button" data-act="open-logs">Open logs</button>
      </div>
    </form>
    ${team ? "" : `<div class="stack card">
      <h2>Call report</h2>
      <p class="muted small">If Lumi had trouble joining or following a call, save a report and send it with your notes. It says which screens and buttons Lumi saw in your recent calls. It has no audio, transcript, chat messages, names or meeting links, and Lumi never sends it anywhere.</p>
      <div class="row-actions">
        <button class="btn" type="button" data-act="save-call-report">Save a call report</button>
      </div>
    </div>`}
    ${flash()}`;
}

function about() {
  const l = ui.licences ?? [];
  const tech = ui.about?.components ?? [];
  const u = ui.update;
  return `<h1>About Lumi</h1>
    <p class="muted lead">Version ${esc(ui.sys?.version ?? "")}. Free and open source (Apache-2.0). Everything runs on this computer.</p>
    <h2>Updates</h2>
    <p class="small muted">${esc(updateLine(u))}</p>
    ${u?.enabled ? `${toggle("auto_update", "Keep Lumi up to date", "Lumi downloads new versions in the background and asks before restarting.", u.auto_update)}
    <div class="row-actions">
      ${u.ready_version ? `<button class="btn btn-primary" data-act="update-restart">Restart to update</button>` : `<button class="btn" data-act="update-check" ${ui.checkingUpdate ? "disabled" : ""}>${ui.checkingUpdate ? "Checking\u2026" : "Check for updates"}</button>`}
    </div>` : ""}
    <h2>Open-source licences</h2>
    <p class="muted small">Lumi is built on these projects and models.</p>
    <div class="table licences">${l.map((x) => `<div class="trow"><span><b>${esc(x.name)}</b><br><small class="muted">${esc(x.what)}</small></span><span class="small">${esc(x.licence)}</span></div>`).join("")}
    ${tech.map((x) => (x.technical_name ? `<div class="trow"><span><b>${esc(x.technical_name)}</b><br><small class="muted">downloaded during setup</small></span><span class="small">${esc(x.license ?? "")}</span></div>` : "")).join("")}</div>
    <p class="small muted">Piper uses espeak-ng (GPL-3.0) for pronunciation; it is shipped and run as a separate program, unmodified, with its source available from its project page.</p>`;
}

function settingsView(section: string) {
  const body = { general, account: accountSection, joining, meetings, audio, models, advanced, about }[section as "general"]?.() ?? general();
  return `<div class="settings">${sectionNav(section)}<div class="section">${body}</div></div>`;
}

function render() {
  const r = ui.route;
  app.innerHTML = `${top()}<main>${r.view === "status" ? statusView() : settingsView(r.section)}</main>`;
  setMascot(app.querySelector<HTMLElement>(".brand .lumi"), ui.snap?.mascot ?? "idle");
  setMascot(app.querySelector<HTMLElement>(".hero-orb .lumi"), ui.snap?.mascot ?? "idle");
}

// ------------------------------------------------------------------------------- data
async function loadComp() {
  ui.comp = await call<CompanionSettings>("companion_get_settings").catch(() => ui.settings?.companion ?? null);
}

async function loadFor(route: Route) {
  if (route.view === "settings") {
    if (route.section === "audio" && !ui.audio) ui.audio = await call<AudioDevices>("list_audio_devices").catch(() => null);
    if (route.section === "advanced" && !ui.paths) ui.paths = await call<Paths>("get_paths").catch(() => null);
    if (route.section === "about") {
      ui.update = await call<UpdateInfo>("update_info").catch(() => null);
      ui.licences ??= await call<Licence[]>("licences").catch(() => []);
      ui.about ??= await api<{ components: [] }>("GET", "/api/setup/about").catch(() => null);
    }
    if (route.section === "joining") await loadComp();
    if (route.section === "meetings") await loadMeetings();
    if (route.section === "account") await loadAccountSection();
  }
  if (route.view === "status" || (route.view === "settings" && route.section === "models")) {
    ui.setup = await api<SetupStatus>("GET", "/api/setup/status").catch(() => ui.setup);
  }
}

async function loadMeetings() {
  if (!ui.comp) await loadComp();
  const [doc, cal] = await Promise.all([
    api<unknown>("GET", "/api/settings").catch(() => null),
    api<unknown>("GET", "/api/companion/calendar").catch(() => null),
  ]);
  ui.meetingSettings = doc ? meetingSettings(doc) : ui.meetingSettings;
  ui.calendar = calendarEvents(cal);
}

async function patchRuntime(patch: Record<string, unknown>, ok = "Saved") {
  await act(async () => {
    const doc = await api<unknown>("PUT", "/api/settings", patch);
    ui.meetingSettings = meetingSettings(doc);
  }, ok);
}

async function patchCompanion(patch: Partial<CompanionSettings> | { apps: Partial<Record<AppKey, AppPolicy>> }, ok = "Saved") {
  await act(async () => {
    ui.comp = await call<CompanionSettings>("companion_update_settings", { patch });
  }, ok);
}

// ------------------------------------------------------------------------------- events
window.addEventListener("hashchange", async () => {
  ui.route = parseRoute(location.hash);
  ui.message = "";
  ui.error = "";
  render();
  await loadFor(ui.route);
  render();
});

app.addEventListener("click", async (ev) => {
  if (await onAccountSettingsClick(ev.target as HTMLElement, render)) return;
  const el = (ev.target as HTMLElement).closest<HTMLElement>("[data-act]");
  if (!el) return;
  switch (el.dataset.act) {
    case "dashboard":
      return act(() => call("open_dashboard", { path: null }));
    case "meeting-page":
      return act(() => call("open_dashboard_page", { page: "meeting" }));
    case "ask-page":
      return act(() => call("open_dashboard_page", { page: "ask" }));
    case "save-team": {
      const dom = app.querySelector<HTMLInputElement>("[data-field=team_domains]");
      const names = app.querySelector<HTMLTextAreaElement>("[data-field=team_names]");
      const { domains, errors } = parseDomains(dom?.value ?? "");
      if (errors.length) {
        ui.error = `Not an email domain: ${errors.join(", ")}`;
        return render();
      }
      return patchRuntime(patches.guests({ team_domains: domains, team_names: parseNames(names?.value ?? "") }), "Team saved");
    }
    case "start":
      return act(() => call("start_services"));
    case "restart":
      return act(async () => {
        await call("stop_services");
        return call("start_services");
      }, "Restarting\u2026");
    case "show-companion":
      return act(() => call("companion_set_visible", { visible: true }));
    case "onboarding":
      return call("show_onboarding_window");
    case "save-calendars": {
      const ta = app.querySelector<HTMLTextAreaElement>("[data-field=calendar_ics_urls]");
      const { urls, errors } = parseIcsUrls(ta?.value ?? "");
      if (errors.length) {
        ui.error = `Not a calendar link: ${errors.join(", ")}`;
        return render();
      }
      return patchCompanion({ calendar_ics_urls: urls }, urls.length ? `Saved ${urls.length} calendar${urls.length > 1 ? "s" : ""}` : "Saved");
    }
    case "install":
      return act(() => api("POST", "/api/setup/install", {}), "Downloading. Progress shows on the orb.");
    case "switch-profile":
      return act(async () => {
        await api("POST", "/api/setup/install", { profile: el.dataset.profile });
        ui.setup = await api<SetupStatus>("GET", "/api/setup/status");
      }, "Switching. Lumi downloads what it needs in the background.");
    case "team-off":
      return act(async () => {
        if (!ui.settings) return;
        ui.settings = await call<DesktopSettings>("save_settings", { settings: { ...ui.settings, team_server: null } });
      }, "Lumi runs on this computer again.");
    case "update-check":
      ui.checkingUpdate = true;
      render();
      return act(async () => {
        try {
          const v = await call<string | null>("update_check");
          ui.update = await call<UpdateInfo>("update_info").catch(() => ui.update);
          return v ? `Lumi ${v} is ready. Restart to update.` : "Lumi is up to date.";
        } finally {
          ui.checkingUpdate = false;
        }
      });
    case "update-restart":
      return act(() => call("update_restart"));
    case "open-data":
      return act(() => call("open_path", { which: "data" }));
    case "open-logs":
      return act(() => call("open_path", { which: "logs" }));
    case "save-call-report":
      return act(async () => {
        const r = await api<{ file: string; calls: number }>("POST", "/api/diagnostics/call-reports/save", { app_version: ui.sys?.version ?? "" });
        await call("open_path", { which: "call-reports" }).catch(() => undefined);
        return r.calls
          ? `Saved ${r.file} with your last ${r.calls === 1 ? "call" : `${r.calls} calls`}. Its folder is open.`
          : `Saved ${r.file}. Lumi hasn't joined a call since it started, so the report is nearly empty.`;
      });
  }
});

app.addEventListener("change", async (ev) => {
  const t = ev.target as HTMLInputElement | HTMLSelectElement;
  if (onAccountSettingsChange(t)) return;
  if (t.closest("#advanced")) {
    // radio choices that show more fields re-render the form
    if (t.name === "llm_runtime" || t.name === "search_backend" || t.name === "backend_mode") {
      if (ui.settings) (ui.settings as Record<string, unknown>)[t.name] = t.value;
      render();
    }
    return;
  }
  if (t instanceof HTMLInputElement && t.dataset.toggle) {
    const name = t.dataset.toggle;
    if (name === "auto_update") {
      return act(async () => {
        if (!ui.settings) return;
        ui.settings = await call<DesktopSettings>("save_settings", { settings: { ...ui.settings, auto_update: t.checked } });
        if (ui.update) ui.update = { ...ui.update, auto_update: t.checked };
      }, "Saved");
    }
    if (name === "show_companion") return act(() => call("companion_set_visible", { visible: t.checked }), "Saved");
    if (name === "voice_muted") return act(() => call("set_voice_muted", { muted: t.checked }), "Saved");
    if (name === "voice_replies") return patchRuntime(patches.voiceReplies(t.checked));
    if (name === "capture_system_audio") {
      return act(async () => {
        ui.settings = await call<DesktopSettings>("set_audio_devices", { input: ui.settings?.input_device ?? null, output: null, systemAudio: t.checked });
      }, "Saved");
    }
    return patchCompanion({ [name]: t.checked } as Partial<CompanionSettings>);
  }
  if (t.name === "join_policy") return patchCompanion({ join_policy: t.value as JoinPolicy });
  if (t.name === "join_mode") return patchCompanion({ join_mode: t.value as JoinMode });
  if (t.name === "guest_mode") return patchRuntime(patches.guests({ mode: t.value as GuestMode }));
  if (t.dataset.field === "web_search") return patchRuntime(patches.webSearch(t.value as WebSearch));
  if (t.dataset.event) {
    const key = t.dataset.event;
    const value = t.value;
    if (!isEventChoice(value)) return;
    return act(async () => {
      await api("PUT", eventChoicePath(key), { lumi: value });
      ui.calendar = (ui.calendar ?? []).map((e) => (e.key === key ? { ...e, lumi: value } : e));
    }, "Saved");
  }
  if (t.dataset.app) return patchCompanion(appPatch(t.dataset.app as AppKey, t.value as AppPolicy));
  if (t.dataset.field === "ask_timeout_s") return patchCompanion({ ask_timeout_s: Number(t.value) });
  if (t.dataset.audio === "input") {
    return act(async () => {
      ui.settings = await call<DesktopSettings>("set_audio_devices", { input: t.value || null, output: null, systemAudio: null });
    }, "Saved");
  }
});

app.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  if (form.id === "team-server" && ui.settings) {
    const fd = new FormData(form);
    const team: TeamServer = { url: String(fd.get("team_url") ?? ""), token: String(fd.get("team_token") ?? "").trim() };
    const problem = teamServerProblem(team);
    if (problem) {
      ui.error = problem;
      return render();
    }
    const next: DesktopSettings = { ...ui.settings, team_server: { url: normalizeTeamAddress(team.url), token: team.token } };
    return act(async () => {
      ui.settings = await call<DesktopSettings>("save_settings", { settings: next });
    }, "Saved. Lumi now uses your team's setup.");
  }
  if (form.id !== "advanced" || !ui.settings) return;
  const fd = new FormData(form);
  const next: DesktopSettings = { ...ui.settings };
  for (const [k, v] of fd.entries()) {
    const val = String(v);
    if (k === "backend_port") next.backend_port = Number(val) || 8000;
    else if (k === "data_dir" || k === "docker_compose_dir" || k === "api_token") (next as Record<string, unknown>)[k] = val.trim() || null;
    else (next as Record<string, unknown>)[k] = val;
  }
  await act(async () => {
    ui.settings = await call<DesktopSettings>("save_settings", { settings: next });
  }, "Saved. Lumi's engine restarts with the new settings.");
});

// ------------------------------------------------------------------------------- start
async function start() {
  await watchAccountSection(() => {
    if (ui.route.view === "settings" && ui.route.section === "account") render();
  });
  await on<ServicesStatus>("services-status", (s) => {
    const was = ui.status?.backend.up;
    ui.status = s;
    if (ui.route.view === "status" || was !== s.backend.up) render();
    if (!was && s.backend.up) void loadFor(ui.route).then(render);
  });
  await on<Snapshot>("lumi://companion", (s) => {
    ui.snap = s;
    ui.comp = s.companion;
    if (ui.route.view === "status") render();
    else setMascot(app.querySelector<HTMLElement>(".brand .lumi"), s.mascot);
  });
  ui.status = await call<ServicesStatus>("get_status").catch(() => null);
  ui.snap = await call<Snapshot>("companion_state").catch(() => null);
  ui.settings = await call<DesktopSettings>("get_settings").catch(() => null);
  ui.comp = ui.snap?.companion ?? ui.settings?.companion ?? null;
  ui.sys = await call<SystemInfo>("system_info").catch(() => null);
  render();
  await loadFor(ui.route);
  render();
}
void start();
