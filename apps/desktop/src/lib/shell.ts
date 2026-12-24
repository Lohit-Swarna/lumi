// Pure logic of the main window shell (routes, status headline). Unit-tested.

export type Section = "general" | "account" | "joining" | "meetings" | "audio" | "models" | "advanced" | "about";
export const SECTIONS: { id: Section; label: string }[] = [
  { id: "general", label: "General" },
  { id: "account", label: "Account" },
  { id: "joining", label: "Joining" },
  { id: "meetings", label: "Meetings" },
  { id: "audio", label: "Audio" },
  { id: "models", label: "Setup" },
  { id: "advanced", label: "Advanced" },
  { id: "about", label: "About" },
];

export type Route = { view: "status" } | { view: "settings"; section: Section };

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split(/[/?]/);
  if (parts[0] === "settings") {
    const s = SECTIONS.find((x) => x.id === parts[1])?.id ?? "general";
    return { view: "settings", section: s };
  }
  return { view: "status" };
}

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

export interface SidecarInfo {
  state: "stopped" | "starting" | "running" | "restarting" | "external" | "failed";
  pid: number | null;
  restarts: number;
  last_error: string | null;
  log_file: string | null;
}

export interface ServicesStatus {
  backend_url: string;
  backend_mode: string;
  llm_runtime: string;
  backend: BackendHealth;
  sidecar: SidecarInfo | null;
  checked_at_ms: number;
}

export type Overall = "ready" | "attention" | "starting" | "stopped" | "unknown";

export function overall(s: ServicesStatus | null): Overall {
  if (!s || !s.checked_at_ms) return "unknown";
  if (s.backend.up) return s.backend.ok ? "ready" : "attention";
  const st = s.sidecar?.state;
  if (st === "starting" || st === "restarting") return "starting";
  return "stopped";
}

/** Headline of the status page, in plain words (no technology names). */
export function headline(s: ServicesStatus | null, setupReady: boolean | null): { title: string; detail: string } {
  switch (overall(s)) {
    case "unknown":
      return { title: "Waking up", detail: "Checking on Lumi's engine." };
    case "ready":
      return { title: "Lumi is ready", detail: "Everything runs on this computer." };
    case "attention":
      if (setupReady === false) return { title: "Setup isn't finished", detail: "Lumi still needs to download what it uses to understand and answer." };
      return { title: "Lumi needs attention", detail: friendly(s!.backend.llm_error ?? s!.backend.error) };
    case "starting":
      return {
        title: s!.sidecar?.state === "restarting" ? "Restarting Lumi's engine" : "Starting Lumi's engine",
        detail: s!.sidecar?.state === "restarting" && s!.sidecar.last_error ? s!.sidecar.last_error : "This takes a few seconds.",
      };
    default:
      return { title: "Lumi's engine is stopped", detail: s!.sidecar?.last_error ?? "Start it to use Lumi." };
  }
}

/** Hide technical details from errors shown in the main view. */
export function friendly(err: string | null | undefined): string {
  if (!err) return "The language model is not available yet.";
  if (/not (pulled|downloaded|found)|no such file|missing/i.test(err)) return "A model is missing. Open Setup to download it again.";
  if (/connect|refused|unreachable|not reachable/i.test(err)) return "The language model isn't running yet.";
  return "The language model is not available yet.";
}

export function dotClass(o: Overall): string {
  return o === "ready" ? "sdot sdot-green" : o === "stopped" ? "sdot sdot-red" : "sdot sdot-amber";
}
