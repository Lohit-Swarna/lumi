// Pure UI logic of the desktop shell (no DOM, no Tauri): unit-tested in state.test.ts.

export type View = "status" | "models" | "settings";

export type SidecarState = "stopped" | "starting" | "running" | "restarting" | "external" | "failed";

export interface BackendHealth {
  up: boolean;
  ok: boolean;
  version: string | null;
  llm_backend: string | null;
  llm_model: string | null;
  llm_error: string | null;
  search_ok: boolean | null;
  error: string | null;
}

export interface ModelInfo {
  name: string;
  size: number;
  modified_at: string;
  parameter_size: string | null;
  quantization_level: string | null;
}

export interface OllamaStatus {
  up: boolean;
  models: ModelInfo[];
  total_size: number;
  error: string | null;
}

export interface SidecarInfo {
  state: SidecarState;
  pid: number | null;
  restarts: number;
  last_error: string | null;
  log_file: string | null;
}

export interface ServicesStatus {
  backend_url: string;
  backend_mode: string;
  backend: BackendHealth;
  sidecar: SidecarInfo | null;
  ollama_url: string;
  ollama: OllamaStatus;
  ollama_installed: boolean;
  ollama_started_by_app: boolean;
  checked_at_ms: number;
  tray_line: string;
}

export interface PullProgress {
  name: string;
  status: string;
  completed: number | null;
  total: number | null;
  done: boolean;
  error: string | null;
}

export type Overall = "ready" | "attention" | "starting" | "stopped" | "unknown";

export function parseRoute(hash: string): View {
  const v = hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  return v === "models" || v === "settings" ? v : "status";
}

export function overall(s: ServicesStatus | null): Overall {
  if (!s || !s.checked_at_ms) return "unknown";
  if (s.backend.up) return s.backend.ok ? "ready" : "attention";
  const st = s.sidecar?.state;
  if (st === "starting" || st === "restarting") return "starting";
  return "stopped";
}

export function headline(s: ServicesStatus | null, defaultModel: string): { title: string; detail: string } {
  switch (overall(s)) {
    case "unknown":
      return { title: "Checking services", detail: "Looking for the backend and Ollama." };
    case "ready":
      return { title: "MeetMind is ready", detail: `Backend ${s!.backend.version ?? ""} at ${s!.backend_url}`.replace("  ", " ") };
    case "attention": {
      const err = s!.backend.llm_error ?? "";
      if (!s!.ollama.up) return { title: "Ollama is not running", detail: "The backend is up, but answers need a local model served by Ollama." };
      if (/not pulled/i.test(err)) return { title: "Model not downloaded", detail: `Pull ${s!.backend.llm_model ?? defaultModel} in Models to enable answers.` };
      return { title: "Backend needs attention", detail: err || s!.backend.error || "The language model is not available." };
    }
    case "starting":
      return {
        title: s!.sidecar?.state === "restarting" ? "Restarting the backend" : "Starting the backend",
        detail: s!.sidecar?.state === "restarting" && s!.sidecar.last_error ? s!.sidecar.last_error : "This takes a few seconds on first launch.",
      };
    default:
      return {
        title: "Services are stopped",
        detail: s!.sidecar?.last_error ?? "Start the services to use MeetMind.",
      };
  }
}

export interface AutoOpenContext {
  status: ServicesStatus | null;
  enabled: boolean;
  alreadyOpened: boolean;
  view: View;
  /** The shell was opened on purpose (from the tray or a link with a route). */
  explicitRoute: boolean;
}

/** Open the dashboard automatically once per launch, when everything is green. */
export function shouldAutoOpen(c: AutoOpenContext): boolean {
  return c.enabled && !c.alreadyOpened && !c.explicitRoute && c.view === "status" && overall(c.status) === "ready";
}

export type OllamaAction = "none" | "start" | "install";

export function ollamaAction(s: ServicesStatus | null): OllamaAction {
  if (!s || s.ollama.up) return "none";
  if (!isLocalUrl(s.ollama_url)) return "none";
  return s.ollama_installed ? "start" : "install";
}

export function isLocalUrl(u: string): boolean {
  try {
    const h = new URL(u).hostname;
    return h === "127.0.0.1" || h === "localhost" || h === "[::1]" || h === "::1";
  } catch {
    return false;
  }
}

export function pullPercent(p: PullProgress | null): number | null {
  if (!p) return null;
  if (p.done) return 100;
  if (!p.total || p.completed == null) return null;
  return Math.max(0, Math.min(100, Math.floor((p.completed / p.total) * 100)));
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 1000) return `${Math.max(0, Math.round(n || 0))} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n;
  let i = -1;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}

/** The model to offer in "Pull model": the backend's configured LLM, else the desktop default. */
export function pickModel(backendSettings: unknown, health: BackendHealth | null, fallback: string): string {
  const fromSettings = (backendSettings as { models?: { llm_model?: unknown } } | null)?.models?.llm_model;
  if (typeof fromSettings === "string" && fromSettings.trim()) return fromSettings.trim();
  const fromHealth = health?.llm_backend === "ollama" ? health.llm_model : null;
  if (fromHealth && /^[\w.\-/]+(:[\w.\-]+)?$/.test(fromHealth)) return fromHealth;
  return fallback || "qwen3:4b";
}

export function hasModel(models: ModelInfo[], wanted: string): boolean {
  const full = wanted.includes(":") ? wanted : `${wanted}:latest`;
  return models.some((m) => m.name === wanted || m.name === full);
}

export function dotClass(up: boolean | null | undefined, pending = false): string {
  if (pending) return "dot dot-amber";
  if (up == null) return "dot";
  return up ? "dot dot-green" : "dot dot-red";
}
