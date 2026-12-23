// First-run download progress: a reducer over GET /api/setup/status and the WS events
// `setup_progress` / `setup_done` (pure, unit-tested).
import type { SetupComponent, SetupStatus } from "./types";

export type Phase = "unknown" | "idle" | "downloading" | "paused" | "done" | "error";

export interface SetupState {
  phase: Phase;
  profile: "standard" | "light" | null;
  diskFree: number | null;
  components: Record<string, SetupComponent>;
  order: string[];
  /** recent (timeMs, downloadedBytes) samples for speed and ETA */
  samples: [number, number][];
  error: string | null;
}

export type SetupEvent =
  | { type: "status"; status: SetupStatus }
  | { type: "progress"; component: SetupComponent; at: number }
  | { type: "done"; ready: boolean }
  | { type: "started" }
  | { type: "paused" }
  | { type: "failed"; error: string };

export const initialSetup: SetupState = {
  phase: "unknown",
  profile: null,
  diskFree: null,
  components: {},
  order: [],
  samples: [],
  error: null,
};

/** Display order: the big ones first. */
const ORDER = ["llm", "whisper", "embedding", "voice", "vad", "runtime"];

const ACTIVE = new Set(["queued", "downloading", "verifying"]);

export function totals(s: SetupState): { downloaded: number; total: number; percent: number } {
  let total = 0;
  let downloaded = 0;
  for (const c of Object.values(s.components)) {
    const size = Math.max(0, c.size_bytes || 0);
    total += size;
    downloaded += c.status === "ready" ? size : Math.min(size, Math.max(0, c.downloaded_bytes || 0));
  }
  const percent = total > 0 ? Math.min(100, Math.floor((downloaded / total) * 100)) : s.phase === "done" ? 100 : 0;
  return { downloaded, total, percent };
}

function phaseOf(components: Record<string, SetupComponent>, ready: boolean, previous: Phase): Phase {
  const list = Object.values(components);
  if (ready || (list.length > 0 && list.every((c) => c.status === "ready"))) return "done";
  if (list.some((c) => ACTIVE.has(c.status))) return "downloading";
  if (list.some((c) => c.status === "error")) return "error";
  if (previous === "paused") return "paused";
  return "idle";
}

function sample(state: SetupState, at: number): [number, number][] {
  const { downloaded } = totals(state);
  const kept = state.samples.filter(([t]) => at - t <= 20_000);
  return [...kept, [at, downloaded] as [number, number]].slice(-40);
}

export function reduce(state: SetupState, ev: SetupEvent): SetupState {
  switch (ev.type) {
    case "status": {
      const components: Record<string, SetupComponent> = {};
      for (const c of ev.status.components) components[c.id] = c;
      const order = Object.keys(components).sort((a, b) => rank(a) - rank(b));
      return {
        ...state,
        components,
        order,
        profile: ev.status.profile,
        diskFree: ev.status.disk_free_bytes ?? null,
        phase: phaseOf(components, ev.status.ready, state.phase),
        error: null,
      };
    }
    case "progress": {
      const components = { ...state.components, [ev.component.id]: { ...state.components[ev.component.id], ...ev.component } };
      const order = state.order.includes(ev.component.id)
        ? state.order
        : [...state.order, ev.component.id].sort((a, b) => rank(a) - rank(b));
      const next: SetupState = { ...state, components, order };
      const phase = state.phase === "paused" && !ACTIVE.has(ev.component.status) ? "paused" : phaseOf(components, false, state.phase);
      const err = ev.component.status === "error" ? ev.component.error ?? "Download failed" : state.error;
      return { ...next, phase, samples: sample(next, ev.at), error: err };
    }
    case "done":
      return { ...state, phase: ev.ready ? "done" : state.phase === "paused" ? "paused" : phaseOf(state.components, false, state.phase), samples: [] };
    case "started":
      return { ...state, phase: "downloading", error: null };
    case "paused":
      return { ...state, phase: "paused", samples: [] };
    case "failed":
      return { ...state, phase: "error", error: ev.error };
  }
}

function rank(id: string): number {
  const i = ORDER.indexOf(id);
  return i < 0 ? ORDER.length : i;
}

/** Bytes per second over the recent samples. */
export function rate(s: SetupState): number | null {
  if (s.samples.length < 2) return null;
  const [t0, b0] = s.samples[0];
  const [t1, b1] = s.samples[s.samples.length - 1];
  if (t1 - t0 < 1500 || b1 <= b0) return null;
  return ((b1 - b0) * 1000) / (t1 - t0);
}

export function eta(s: SetupState): number | null {
  const r = rate(s);
  if (!r) return null;
  const { downloaded, total } = totals(s);
  return Math.max(0, (total - downloaded) / r);
}

/** A download error in plain words (the engine's message names files and settings). */
export function friendlyError(err: string | null | undefined): string {
  const e = (err ?? "").toLowerCase();
  if (!e) return "The download did not finish.";
  if (/space|disk full|no room|enospc/.test(e)) return "There isn't enough free disk space.";
  if (/checksum|sha|corrupt|verify|mismatch/.test(e)) return "A download was damaged. Try again.";
  if (/proxy|connect|network|internet|timed? ?out|dns|resolve|unreachable|refused|ssl|certificate|403|404|50\d/.test(e))
    return "I couldn't reach the download server. Check your internet connection and try again.";
  if (/cancel/.test(e)) return "The download was stopped.";
  return "The download did not finish. Try again.";
}

/** Components worth showing: bundled ones (tiny and already there) are hidden. */
export function visibleComponents(s: SetupState): SetupComponent[] {
  return s.order
    .map((id) => s.components[id])
    .filter((c): c is SetupComponent => !!c && !(c.status === "ready" && (c.size_bytes ?? 0) < 1_000_000));
}

/** Generic labels: the UI never shows model or library names. */
export function componentLabel(id: string): { name: string; detail: string } {
  switch (id) {
    case "llm":
      return { name: "Language model", detail: "Understands questions and writes answers" };
    case "whisper":
      return { name: "Speech recognition", detail: "Turns what people say into text" };
    case "embedding":
      return { name: "Search memory", detail: "Finds what was said earlier" };
    case "voice":
      return { name: "Voice", detail: "Lets Lumi read answers aloud" };
    case "vad":
      return { name: "Voice detection", detail: "Knows when someone is speaking" };
    case "runtime":
      return { name: "Engine", detail: "Runs everything on this computer" };
    default:
      return { name: "Component", detail: "" };
  }
}

export function statusLabel(c: SetupComponent): string {
  switch (c.status) {
    case "ready":
      return "Ready";
    case "queued":
      return "Waiting";
    case "downloading":
      return "Downloading";
    case "verifying":
      return "Checking";
    case "error":
      return "Failed";
    default:
      return "Not downloaded";
  }
}

/** Download sizes shown before a profile is chosen (the backend's numbers replace them). */
export const PROFILE_INFO = {
  standard: {
    title: "Standard",
    size: "About 3.2 GB",
    memory: "Best with 12 GB of memory or more",
    detail: "Sharper answers and more accurate transcripts.",
  },
  light: {
    title: "Light",
    size: "About 2.2 GB",
    memory: "For computers with 8 GB of memory",
    detail: "Faster and lighter. Good for older laptops.",
  },
} as const;
