export type Status =
  | "pending" | "launching" | "joining" | "waiting_admission" | "in_meeting" | "ending" | "ended" | "failed";

export interface Summary {
  title: string;
  overview: string;
  key_points: string[];
  decisions: string[];
  action_items: { owner: string; task: string; due: string }[];
  open_questions: string[];
}

export interface Meeting {
  id: string;
  title: string;
  url: string;
  platform: string;
  bot_name: string;
  status: Status;
  status_detail: string;
  language: string;
  translate_to: string;
  voice_replies: boolean;
  chat_replies: boolean;
  post_translations: boolean;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  summary: Summary | null;
}

export interface Segment {
  id: number;
  meeting_id: string;
  created_at: string;
  offset_s: number;
  duration_s: number;
  speaker: string;
  source: "audio" | "chat" | "assistant";
  text: string;
  language: string;
  translation: string;
}

export interface Source { index: number; title: string; url: string; domain: string; snippet: string }

export interface Interaction {
  id: number;
  meeting_id: string;
  created_at: string;
  channel: string;
  asked_by: string;
  question: string;
  answer: string;
  sources: Source[];
  used_search: boolean;
  latency_ms: number;
}

export interface MeetingDetail {
  meeting: Meeting;
  segments: Segment[];
  interactions: Interaction[];
  notes: string;
  live: boolean;
  diagnostics: Record<string, unknown> | null;
}

export interface Health {
  ok: boolean;
  llm: { backend: string; ok: boolean; model?: string; error?: string; available_models?: string[] };
  search: { ok: boolean; url?: string; error?: string };
  stt: { backend: string; ok: boolean; model?: string; loaded?: boolean; error?: string };
  tts: { backend: string; ok: boolean; voice?: string; error?: string };
  bots: { active: number; limit: number };
  version: string;
}

export interface AskResult {
  answer: string;
  sources: Source[];
  used_search: boolean;
  latency_ms: number;
  spoken?: string;
  action?: string;
  error?: string | null;
}

const TOKEN_KEY = "openmeet.token";
export const getToken = () => localStorage.getItem(TOKEN_KEY) || "";
export const setToken = (t: string) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function request<T>(method: string, path: string, body?: unknown, raw = false): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  const res = await fetch(path, { method, headers, body: payload });
  if (!res.ok) {
    let msg = res.statusText;
    try { const j = await res.json(); msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail); } catch { /* not json */ }
    if (res.status === 401) window.dispatchEvent(new Event("openmeet:auth"));
    throw new ApiError(res.status, msg);
  }
  return (raw ? res.blob() : res.json()) as Promise<T>;
}

export const api = {
  health: () => request<Health>("GET", "/api/health"),
  config: () => request<{ app_name: string; default_bot_name: string; model: string; whisper_model: string; auth: boolean }>("GET", "/api/config"),
  meetings: () => request<Meeting[]>("GET", "/api/meetings"),
  meeting: (id: string) => request<MeetingDetail>("GET", `/api/meetings/${id}`),
  detect: (url: string) => request<{ url: string; platform: string }>("GET", `/api/meetings/detect?url=${encodeURIComponent(url)}`),
  start: (body: Partial<Meeting> & { url: string }) => request<Meeting>("POST", "/api/meetings", body),
  startTest: (platform: "meet" | "teams", botName: string) =>
    request<Meeting>("POST", `/api/meetings/test?platform=${platform}&bot_name=${encodeURIComponent(botName)}`),
  stop: (id: string) => request<{ stopping: boolean }>("POST", `/api/meetings/${id}/stop`),
  remove: (id: string) => request<{ deleted: boolean }>("DELETE", `/api/meetings/${id}`),
  ask: (id: string, question: string, broadcast: boolean) =>
    request<AskResult>("POST", `/api/meetings/${id}/ask`, { question, broadcast }),
  simulate: (id: string, body: { say?: string; chat?: string; sender?: string }) =>
    request<Record<string, unknown>>("POST", `/api/meetings/${id}/simulate`, body),
  regenerateSummary: (id: string) => request<Summary>("POST", `/api/meetings/${id}/summary`),
  exportUrl: (id: string, format: string) => {
    const t = getToken();
    return `/api/meetings/${id}/export?format=${format}${t ? `&token=${encodeURIComponent(t)}` : ""}`;
  },
  playAsk: (question: string, force_search: boolean) =>
    request<AskResult>("POST", "/api/assistant/ask", { question, force_search }),
  translate: (text: string, target: string) => request<{ translation: string }>("POST", "/api/assistant/translate", { text, target }),
  speak: (text: string) => request<Blob>("POST", "/api/assistant/speak", { text }, true),
  transcribe: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<{ text: string; language: string; seconds: number; latency_ms: number }>("POST", "/api/assistant/transcribe", fd);
  },
};

export function wsUrl(meeting = "*") {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const t = getToken();
  return `${proto}://${location.host}/api/ws?meeting=${encodeURIComponent(meeting)}${t ? `&token=${encodeURIComponent(t)}` : ""}`;
}

export const ACTIVE: Status[] = ["pending", "launching", "joining", "waiting_admission", "in_meeting", "ending"];

export const LANGUAGES: [string, string][] = [
  ["", "Auto-detect"], ["en", "English"], ["hi", "Hindi"], ["ta", "Tamil"], ["te", "Telugu"], ["kn", "Kannada"],
  ["ml", "Malayalam"], ["bn", "Bengali"], ["mr", "Marathi"], ["es", "Spanish"], ["fr", "French"], ["de", "German"],
  ["it", "Italian"], ["pt", "Portuguese"], ["nl", "Dutch"], ["ja", "Japanese"], ["ko", "Korean"], ["zh", "Chinese"],
  ["ar", "Arabic"], ["ru", "Russian"], ["tr", "Turkish"], ["id", "Indonesian"], ["vi", "Vietnamese"],
];
