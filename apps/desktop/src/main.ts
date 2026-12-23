// MeetMind AI desktop shell: service status, model management and desktop settings.
// Once the backend is healthy the window is navigated to the dashboard served by the backend.
import "../../../packages/ui/tokens.css";
import "./styles.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  dotClass,
  formatBytes,
  hasModel,
  headline,
  ollamaAction,
  overall,
  parseRoute,
  pickModel,
  pullPercent,
  shouldAutoOpen,
  type PullProgress,
  type ServicesStatus,
  type View,
} from "./state";

interface Settings {
  backend_mode: "sidecar" | "docker" | "external";
  backend_port: number;
  external_backend_url: string;
  ollama_url: string;
  searxng_url: string;
  data_dir: string | null;
  docker_compose_dir: string | null;
  start_services_on_launch: boolean;
  manage_ollama: boolean;
  autostart: boolean;
  start_minimized: boolean;
  auto_open_dashboard: boolean;
  input_device: string | null;
  output_device: string | null;
  default_model: string;
  extra_env: Record<string, string>;
}
interface AudioDevice { name: string; is_default: boolean }
interface AudioDevices { host: string; inputs: AudioDevice[]; outputs: AudioDevice[]; warning: string | null }
interface Paths { settings_file: string; data_dir: string; log_dir: string; dashboard_dist: string | null; ollama_models_dir: string; browser: string | null; docker_available: boolean }
interface BackendInfo { auth: { auth_required?: boolean; password_login?: boolean } | null; settings: unknown; settings_error: string | null; config: unknown }

const inTauri = "__TAURI_INTERNALS__" in window;
const app = document.getElementById("app")!;

const ui = {
  view: parseRoute(location.hash) as View,
  explicitRoute: location.hash.length > 1,
  status: null as ServicesStatus | null,
  settings: null as Settings | null,
  backendInfo: null as BackendInfo | null,
  paths: null as Paths | null,
  audio: null as AudioDevices | null,
  pull: null as PullProgress | null,
  pulling: false,
  busy: "" as string,
  message: "" as string,
  error: "" as string,
  autoOpened: false,
  autoOpenTimer: 0 as number,
};

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(cmd, args);
}

async function act(label: string, fn: () => Promise<unknown>) {
  ui.busy = label;
  ui.error = "";
  ui.message = "";
  render();
  try {
    const r = await fn();
    if (typeof r === "string" && r) ui.message = r;
  } catch (e) {
    ui.error = String(e);
  } finally {
    ui.busy = "";
    render();
  }
}

// ------------------------------------------------------------------ views
const logo = `<svg viewBox="0 0 64 64" width="26" height="26" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#111115"/><rect x=".5" y=".5" width="63" height="63" rx="13.5" stroke="#26262e" fill="none"/><path d="M16 42V22l8 12 8-14 8 14 8-12v20" stroke="url(#lg)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/><defs><linearGradient id="lg" x1="16" y1="20" x2="48" y2="44" gradientUnits="userSpaceOnUse"><stop stop-color="#c4b5fd"/><stop offset="1" stop-color="#7aa2f7"/></linearGradient></defs></svg>`;

function nav() {
  const tab = (v: View, label: string) =>
    `<a href="#/${v}" class="tab ${ui.view === v ? "active" : ""}" data-nav="${v}">${label}</a>`;
  const ready = overall(ui.status) === "ready" || overall(ui.status) === "attention";
  return `<header class="top">
    <div class="brand">${logo}<span>MeetMind AI</span></div>
    <nav>${tab("status", "Status")}${tab("models", "Models")}${tab("settings", "Settings")}</nav>
    <button class="btn btn-primary" data-act="dashboard" ${ready ? "" : "disabled"}>Open dashboard</button>
  </header>`;
}

function flash() {
  if (ui.error) return `<div class="flash flash-error">${esc(ui.error)}</div>`;
  if (ui.message) return `<div class="flash">${esc(ui.message)}</div>`;
  return "";
}

function row(label: string, value: string) {
  return `<div class="kv"><span>${label}</span><span>${value}</span></div>`;
}

function statusView() {
  const s = ui.status;
  const o = overall(s);
  const model = pickModel(ui.backendInfo?.settings, s?.backend ?? null, ui.settings?.default_model ?? "qwen3:4b");
  const h = headline(s, model);
  const side = s?.sidecar;
  const oa = ollamaAction(s);
  const auth = ui.backendInfo?.auth;
  const opening = ui.autoOpenTimer !== 0;
  return `
  <section class="hero hero-${o}">
    <div class="hero-text">
      <div class="eyebrow"><span class="${dotClass(o === "ready" ? true : o === "stopped" ? false : null, o === "starting" || o === "attention")}"></span>${o === "ready" ? "All systems running" : o === "starting" ? "Starting" : o === "attention" ? "Running with warnings" : o === "unknown" ? "Checking" : "Stopped"}</div>
      <h1>${esc(h.title)}</h1>
      <p>${esc(opening ? "Opening the dashboard..." : h.detail)}</p>
    </div>
    <div class="hero-actions">
      <button class="btn" data-act="start" ${ui.busy ? "disabled" : ""}>${ui.busy === "start" ? "Starting..." : "Start services"}</button>
      <button class="btn btn-ghost" data-act="stop" ${ui.busy ? "disabled" : ""}>${ui.busy === "stop" ? "Stopping..." : "Stop services"}</button>
    </div>
  </section>
  ${flash()}
  <section class="grid">
    <article class="card">
      <header><span class="${dotClass(s?.backend.up, side?.state === "starting" || side?.state === "restarting")}"></span><h2>Backend</h2><span class="tag">${esc(s?.backend_mode ?? "")}</span></header>
      ${row("URL", `<code>${esc(s?.backend_url ?? "")}</code>`)}
      ${row("State", esc(s?.backend.up ? "running" : side?.state ?? "stopped"))}
      ${s?.backend.version ? row("Version", esc(s.backend.version)) : ""}
      ${side?.pid ? row("Process", `pid ${side.pid}${side.restarts ? `, ${side.restarts} restart(s)` : ""}`) : ""}
      ${s?.backend.llm_backend ? row("Language model", esc(`${s.backend.llm_backend}: ${s.backend.llm_model ?? ""}`)) : ""}
      ${s?.backend.search_ok != null ? row("Web search", s.backend.search_ok ? "SearXNG reachable" : "SearXNG not reachable") : ""}
      ${auth ? row("Sign-in", auth.auth_required ? (auth.password_login ? "password required" : "token required") : "not required") : ""}
      ${side?.last_error && !s?.backend.up ? `<p class="note note-error">${esc(side.last_error)}</p>` : ""}
      ${side?.log_file ? `<button class="link" data-act="logs">Open logs</button>` : ""}
    </article>
    <article class="card">
      <header><span class="${dotClass(s?.ollama.up)}"></span><h2>Ollama</h2><span class="tag">LLM runtime</span></header>
      ${row("URL", `<code>${esc(s?.ollama_url ?? "")}</code>`)}
      ${row("State", s?.ollama.up ? `running${s.ollama_started_by_app ? " (started by MeetMind)" : ""}` : "stopped")}
      ${s?.ollama.up ? row("Models", `${s.ollama.models.length} installed, ${formatBytes(s.ollama.total_size)}`) : ""}
      ${s?.ollama.up ? row(esc(model), hasModel(s.ollama.models, model) ? "downloaded" : `<button class="link" data-nav="models">not downloaded, pull it</button>`) : ""}
      ${oa === "start" ? `<div class="actions"><button class="btn" data-act="ollama-start">Start Ollama</button></div>` : ""}
      ${oa === "install" ? `<p class="note">Ollama is not installed. MeetMind uses it to run the language model locally.</p><div class="actions"><button class="btn" data-act="ollama-download">Download Ollama</button></div>` : ""}
    </article>
  </section>`;
}

function modelsView() {
  const s = ui.status;
  const model = pickModel(ui.backendInfo?.settings, s?.backend ?? null, ui.settings?.default_model ?? "qwen3:4b");
  const pct = pullPercent(ui.pull);
  const models = s?.ollama.models ?? [];
  return `
  ${flash()}
  <section class="card">
    <header><h2>Local models</h2><span class="tag">${s?.ollama.up ? `${models.length} installed, ${formatBytes(s.ollama.total_size)} on disk` : "Ollama stopped"}</span></header>
    ${s?.ollama.up
      ? models.length
        ? `<table class="table"><thead><tr><th>Model</th><th>Parameters</th><th>Quantization</th><th class="num">Size</th></tr></thead><tbody>${models
            .map((m) => `<tr><td><code>${esc(m.name)}</code></td><td>${esc(m.parameter_size ?? "")}</td><td>${esc(m.quantization_level ?? "")}</td><td class="num">${formatBytes(m.size)}</td></tr>`)
            .join("")}</tbody></table>`
        : `<p class="note">No models yet.</p>`
      : `<p class="note">Start Ollama to list and download models.</p>`}
    ${ui.paths ? `<p class="muted small">Stored in <code>${esc(ui.paths.ollama_models_dir)}</code></p>` : ""}
  </section>
  <section class="card">
    <header><h2>Pull a model</h2></header>
    <div class="pull">
      <input id="pull-name" value="${esc(ui.pull?.name && ui.pulling ? ui.pull.name : model)}" spellcheck="false" ${ui.pulling ? "disabled" : ""}/>
      <button class="btn btn-primary" data-act="pull" ${ui.pulling || !s?.ollama.up ? "disabled" : ""}>${ui.pulling ? "Pulling..." : "Pull model"}</button>
    </div>
    ${ui.pull ? `<div class="progress"><div class="bar" style="width:${pct ?? (ui.pull.done ? 100 : 0)}%"></div></div>
      <p class="muted small">${esc(ui.pull.error ? `Error: ${ui.pull.error}` : ui.pull.status)}${pct != null && !ui.pull.done ? ` - ${pct}%${ui.pull.total ? ` of ${formatBytes(ui.pull.total)}` : ""}` : ""}</p>` : ""}
  </section>
  <section class="card">
    <header><h2>Hardware requirements</h2></header>
    <div class="req">
      ${row("Memory", "8 GB minimum, 16 GB recommended")}
      ${row("Language model", "Qwen3 4B, about 2.5 GB")}
      ${row("Speech recognition", "Whisper small, about 0.5 GB")}
      ${row("Voice", "Piper voice, about 60 MB")}
      ${row("Embeddings", "nomic-embed-text, about 270 MB")}
      ${row("GPU", "Optional. Ollama and Whisper use NVIDIA CUDA or Apple Metal when available")}
    </div>
  </section>`;
}

function opt(value: string, label: string, selected: boolean) {
  return `<option value="${esc(value)}" ${selected ? "selected" : ""}>${esc(label)}</option>`;
}

function check(name: keyof Settings, label: string, hint = "") {
  const v = ui.settings?.[name] as boolean;
  return `<label class="check"><input type="checkbox" name="${name}" ${v ? "checked" : ""}/><span><b>${label}</b>${hint ? `<small>${hint}</small>` : ""}</span></label>`;
}

function settingsView() {
  const st = ui.settings;
  if (!st) return `<p class="muted">Loading...</p>`;
  const a = ui.audio;
  const field = (name: string, label: string, value: string, extra = "") =>
    `<label class="field"><span>${label}</span><input name="${name}" value="${esc(value)}" spellcheck="false" ${extra}/></label>`;
  return `
  ${flash()}
  <form id="settings" class="stack">
    <section class="card">
      <header><h2>Backend</h2></header>
      <div class="seg">
        ${(["sidecar", "docker", "external"] as const)
          .map((m) => `<label class="${st.backend_mode === m ? "on" : ""}"><input type="radio" name="backend_mode" value="${m}" ${st.backend_mode === m ? "checked" : ""}/>${{ sidecar: "Bundled", docker: "Docker", external: "Existing server" }[m]}</label>`)
          .join("")}
      </div>
      <p class="muted small">${{
        sidecar: "Runs the bundled backend on this computer. No Python or Docker needed.",
        docker: "Runs docker compose up -d in a MeetMind checkout (backend, SearXNG and Ollama containers).",
        external: "Uses a MeetMind backend that is already running, for example on another machine.",
      }[st.backend_mode]}</p>
      <div class="fields">
        ${st.backend_mode !== "external" ? field("backend_port", "Backend port", String(st.backend_port), 'type="number" min="1024" max="65535"') : ""}
        ${st.backend_mode === "external" ? field("external_backend_url", "Backend URL", st.external_backend_url, 'placeholder="http://192.168.1.20:8000"') : ""}
        ${st.backend_mode === "docker" ? field("docker_compose_dir", "MeetMind checkout folder", st.docker_compose_dir ?? "", 'placeholder="/home/me/meetmind-ai"') : ""}
        ${field("ollama_url", "Ollama URL", st.ollama_url)}
        ${field("searxng_url", "SearXNG URL", st.searxng_url)}
        ${st.backend_mode === "sidecar" ? field("data_dir", "Data folder", st.data_dir ?? "", `placeholder="${esc(ui.paths ? `Default: ${ui.paths.data_dir}` : "Default")}"`) : ""}
      </div>
      ${st.backend_mode === "docker" && ui.paths && !ui.paths.docker_available ? `<p class="note note-error">Docker was not found on PATH. <button type="button" class="link" data-act="docker-download">Get Docker</button></p>` : ""}
    </section>
    <section class="card">
      <header><h2>Startup</h2></header>
      ${check("start_services_on_launch", "Start services when MeetMind opens")}
      ${check("manage_ollama", "Start Ollama if it is installed but not running")}
      ${check("auto_open_dashboard", "Open the dashboard when the backend is ready")}
      ${check("autostart", "Open MeetMind at login")}
      ${check("start_minimized", "Start minimized to the tray")}
    </section>
    <section class="card">
      <header><h2>Audio devices</h2>${a ? `<span class="tag">${esc(a.host)}</span>` : ""}</header>
      <div class="fields">
        <label class="field"><span>Microphone</span><select name="input_device">${opt("", "System default", !st.input_device)}${(a?.inputs ?? []).map((d) => opt(d.name, d.name + (d.is_default ? " (default)" : ""), st.input_device === d.name)).join("")}</select></label>
        <label class="field"><span>Speaker</span><select name="output_device">${opt("", "System default", !st.output_device)}${(a?.outputs ?? []).map((d) => opt(d.name, d.name + (d.is_default ? " (default)" : ""), st.output_device === d.name)).join("")}</select></label>
      </div>
      ${a?.warning ? `<p class="muted small">${esc(a.warning)}</p>` : ""}
    </section>
    <div class="savebar">
      <span class="muted small">${ui.paths ? `Saved to <code>${esc(ui.paths.settings_file)}</code>` : ""}</span>
      <span>
        <button type="button" class="btn btn-ghost" data-act="data">Open data folder</button>
        <button type="button" class="btn btn-ghost" data-act="logs">Open logs</button>
        <button type="submit" class="btn btn-primary" ${ui.busy ? "disabled" : ""}>${ui.busy === "save" ? "Saving..." : "Save"}</button>
      </span>
    </div>
    <p class="muted small">Assistant settings (bot name, models, languages, privacy) are in the dashboard. Changes to ports or URLs apply after Stop and Start services.</p>
  </form>`;
}

function render() {
  if (!inTauri) {
    app.innerHTML = `${nav()}<main><section class="card"><h2>Desktop shell</h2><p class="muted">This page runs inside the MeetMind AI desktop app.</p></section></main>`;
    return;
  }
  const focused = document.activeElement as HTMLInputElement | null;
  const keep = focused?.id === "pull-name" ? focused.value : null;
  if (ui.view === "settings" && document.getElementById("settings")?.contains(focused)) {
    // Do not rebuild a form the user is typing in; status updates arrive every few seconds.
    updateNavOnly();
    return;
  }
  app.innerHTML = `${nav()}<main>${ui.view === "status" ? statusView() : ui.view === "models" ? modelsView() : settingsView()}</main>`;
  if (keep != null) {
    const el = document.getElementById("pull-name") as HTMLInputElement | null;
    if (el) {
      el.value = keep;
      el.focus();
    }
  }
}

function updateNavOnly() {
  const header = app.querySelector("header.top");
  if (header) header.outerHTML = nav();
}

// ------------------------------------------------------------------ behaviour
function maybeAutoOpen() {
  if (
    ui.autoOpenTimer === 0 &&
    shouldAutoOpen({
      status: ui.status,
      enabled: ui.settings?.auto_open_dashboard ?? true,
      alreadyOpened: ui.autoOpened,
      view: ui.view,
      explicitRoute: ui.explicitRoute,
    })
  ) {
    ui.autoOpenTimer = window.setTimeout(() => {
      ui.autoOpenTimer = 0;
      if (overall(ui.status) === "ready" && ui.view === "status") {
        ui.autoOpened = true;
        call("open_dashboard").catch((e) => {
          ui.error = String(e);
          render();
        });
      }
    }, 1500);
    render();
  }
}

function readForm(form: HTMLFormElement): Settings {
  const f = new FormData(form);
  const base = { ...ui.settings! };
  const str = (k: string) => (f.has(k) ? String(f.get(k)).trim() : undefined);
  const mode = (str("backend_mode") ?? base.backend_mode) as Settings["backend_mode"];
  const port = str("backend_port");
  return {
    ...base,
    backend_mode: mode,
    backend_port: port !== undefined ? Number(port) : base.backend_port,
    external_backend_url: str("external_backend_url") ?? base.external_backend_url,
    docker_compose_dir: str("docker_compose_dir") ?? base.docker_compose_dir,
    ollama_url: str("ollama_url") ?? base.ollama_url,
    searxng_url: str("searxng_url") ?? base.searxng_url,
    data_dir: str("data_dir") ?? base.data_dir,
    input_device: str("input_device") || null,
    output_device: str("output_device") || null,
    start_services_on_launch: f.has("start_services_on_launch"),
    manage_ollama: f.has("manage_ollama"),
    auto_open_dashboard: f.has("auto_open_dashboard"),
    autostart: f.has("autostart"),
    start_minimized: f.has("start_minimized"),
  };
}

async function loadBackendInfo() {
  if (!ui.status?.backend.up) return;
  try {
    ui.backendInfo = await call<BackendInfo>("backend_info");
  } catch {
    /* optional */
  }
}

app.addEventListener("click", (ev) => {
  const t = (ev.target as HTMLElement).closest<HTMLElement>("[data-act],[data-nav]");
  if (!t) return;
  if (t.dataset.nav) {
    ev.preventDefault();
    location.hash = `#/${t.dataset.nav}`;
    return;
  }
  switch (t.dataset.act) {
    case "dashboard":
      ui.autoOpened = true;
      void act("dashboard", () => call("open_dashboard"));
      break;
    case "start":
      ui.autoOpened = false;
      ui.explicitRoute = false;
      void act("start", () => call<string>("start_services"));
      break;
    case "stop":
      void act("stop", () => call<string>("stop_services"));
      break;
    case "ollama-start":
      void act("ollama", () => call<string>("ollama_start"));
      break;
    case "ollama-download":
      void call("open_url", { target: "ollama_download" });
      break;
    case "docker-download":
      void call("open_url", { target: "docker_download" });
      break;
    case "logs":
      void call("open_path", { which: "logs" }).catch((e) => ((ui.error = String(e)), render()));
      break;
    case "data":
      void call("open_path", { which: "data" }).catch((e) => ((ui.error = String(e)), render()));
      break;
    case "pull": {
      const name = (document.getElementById("pull-name") as HTMLInputElement).value.trim();
      if (!name) return;
      ui.pulling = true;
      ui.pull = { name, status: "starting download", completed: null, total: null, done: false, error: null };
      render();
      call("ollama_pull", { name })
        .then(() => (ui.message = `${name} is ready`))
        .catch((e) => (ui.error = String(e)))
        .finally(() => {
          ui.pulling = false;
          render();
        });
      break;
    }
  }
});

app.addEventListener("change", (ev) => {
  const t = ev.target as HTMLInputElement;
  if (t.name === "backend_mode" && ui.settings) {
    ui.settings = readForm(t.form!);
    (document.activeElement as HTMLElement | null)?.blur();
    render();
  }
});

app.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const next = readForm(ev.target as HTMLFormElement);
  (document.activeElement as HTMLElement | null)?.blur();
  void act("save", async () => {
    const [saved] = await Promise.all([
      call<Settings>("save_settings", { settings: next }),
    ]);
    ui.settings = saved;
    ui.paths = await call<Paths>("get_paths");
    return "Settings saved";
  });
});

window.addEventListener("hashchange", () => {
  ui.view = parseRoute(location.hash);
  ui.explicitRoute = true;
  ui.error = "";
  ui.message = "";
  if (ui.view === "settings") void loadAudio();
  render();
});

async function loadAudio() {
  try {
    ui.audio = await call<AudioDevices>("list_audio_devices");
    render();
  } catch (e) {
    ui.audio = { host: "", inputs: [], outputs: [], warning: String(e) };
  }
}

async function init() {
  render();
  if (!inTauri) return;
  await listen<ServicesStatus>("services-status", async (e) => {
    const wasUp = ui.status?.backend.up;
    ui.status = e.payload;
    if (!wasUp && e.payload.backend.up) await loadBackendInfo();
    render();
    maybeAutoOpen();
  });
  await listen<PullProgress>("model-pull", (e) => {
    ui.pull = e.payload;
    render();
  });
  [ui.settings, ui.paths, ui.status] = await Promise.all([
    call<Settings>("get_settings"),
    call<Paths>("get_paths"),
    call<ServicesStatus>("get_status"),
  ]);
  if (ui.view === "settings") void loadAudio();
  await loadBackendInfo();
  render();
  // Ask for a fresh check right away rather than waiting for the next tick.
  ui.status = await call<ServicesStatus>("refresh");
  await loadBackendInfo();
  render();
  maybeAutoOpen();
}

void init();
