import type { Health, HealthComponent } from "./types";

export type HealthState = "ok" | "down" | "missing";

export interface ComponentReport {
  key: string;
  label: string;
  role: string;
  state: HealthState;
  details: string[];
  error?: string;
  fix?: string;
}

const META: Record<string, { label: string; role: string; fix: string }> = {
  llm: { label: "Language model", role: "Answers, summaries and intent detection", fix: "docker compose up -d ollama && docker compose exec ollama ollama pull qwen3:4b" },
  embedding: { label: "Embeddings", role: "Semantic memory and transcript search", fix: "docker compose exec ollama ollama pull nomic-embed-text" },
  search: { label: "Web search", role: "SearXNG metasearch for cited answers", fix: "docker compose up -d searxng  (enable the json format in searxng/settings.yml)" },
  stt: { label: "Speech recognition", role: "Whisper transcription", fix: "Set MA_WHISPER_MODEL=small and check that the model downloaded into ./models" },
  vad: { label: "Voice activity", role: "Detects when someone is speaking", fix: "Set MA_VAD_ENGINE=energy to fall back to the built-in detector" },
  tts: { label: "Voice", role: "Speaks answers into the call", fix: "Download a Piper voice into ./models/piper (see README) or set MA_TTS_BACKEND=espeak" },
  database: { label: "Database", role: "Meetings, transcripts and settings", fix: "Check that MA_DATA_DIR is writable and has free space" },
  redis: { label: "Redis", role: "Event fan-out and job queue", fix: "docker compose up -d redis" },
  bots: { label: "Meeting bots", role: "Headless browsers that join calls", fix: "Raise MA_MAX_CONCURRENT_BOTS or end an idle meeting" },
};

export const COMPONENT_ORDER = ["llm", "embedding", "search", "stt", "vad", "tts", "database", "redis", "bots"];

function str(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}

function describe(key: string, c: HealthComponent): string[] {
  const out: string[] = [];
  if (str(c.backend)) out.push(`Backend: ${c.backend}`);
  if (str(c.model)) out.push(`Model: ${c.model}${c.loaded === true ? " (loaded)" : c.loaded === false ? " (loads on first use)" : ""}`);
  if (str(c.voice)) out.push(`Voice: ${c.voice}`);
  if (str(c.url)) out.push(`URL: ${c.url}`);
  if (key === "llm" && Array.isArray(c.available_models))
    out.push(`Installed: ${c.available_models.length ? c.available_models.join(", ") : "none"}`);
  if (str(c.detail)) out.push(String(c.detail));
  for (const [k, v] of Object.entries(c)) {
    if (["ok", "backend", "model", "voice", "url", "available_models", "detail", "fix", "error", "loaded"].includes(k)) continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      const label = k.replace(/_/g, " ");
      out.push(`${label.charAt(0).toUpperCase()}${label.slice(1)}: ${String(v)}`);
    }
  }
  return out;
}

export function normalizeHealth(h: Health): ComponentReport[] {
  const keys = new Set(COMPONENT_ORDER);
  for (const [k, v] of Object.entries(h)) if (v && typeof v === "object" && !Array.isArray(v)) keys.add(k);
  const out: ComponentReport[] = [];
  for (const key of keys) {
    const meta = META[key] ?? { label: key.replace(/_/g, " "), role: "", fix: "" };
    const raw = h[key];
    if (!raw || typeof raw !== "object") {
      out.push({ key, label: meta.label, role: meta.role, state: "missing", details: ["Not reported by this server version"] });
      continue;
    }
    if (key === "bots") {
      const b = raw as { active?: number; limit?: number; ok?: boolean };
      const full = typeof b.active === "number" && typeof b.limit === "number" && b.limit > 0 && b.active >= b.limit;
      out.push({
        key, label: meta.label, role: meta.role,
        state: b.ok === false || full ? "down" : "ok",
        details: [`${b.active ?? 0} running`, `limit ${b.limit ?? "?"}`],
        error: full ? "All bot slots are in use" : undefined,
        fix: full ? meta.fix : undefined,
      });
      continue;
    }
    const c = raw as HealthComponent;
    const ok = c.ok === true;
    out.push({
      key, label: meta.label, role: meta.role,
      state: ok ? "ok" : "down",
      details: describe(key, c),
      error: ok ? undefined : str(c.error) ?? "Not responding",
      fix: ok ? undefined : str(c.fix) ?? meta.fix,
    });
  }
  return out;
}
