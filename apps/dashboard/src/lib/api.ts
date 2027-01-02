/**
 * Typed client for the Lumi REST API (docs/architecture/interfaces.md).
 *
 * - Adds `Authorization: Bearer <token>` when a token is stored.
 * - On 401 it clears nothing by itself but emits `lumi:unauthorized` so the app can show the login page.
 * - In demo mode (VITE_DEMO=1 or `?demo=1`) every call is answered by the in-browser fixture server instead.
 */
import type {
  AccountStatus,
  Activity,
  Artifact,
  ArtifactKind,
  AskResult,
  CalendarStatus,
  EventChoice,
  AuthStatus,
  Detection,
  DetectionResponse,
  DetectionResult,
  ExportFormat,
  Health,
  Interaction,
  LoginResult,
  Meeting,
  MeetingDetail,
  MemoryAnswer,
  Models,
  PublicConfig,
  RecapEmail,
  SearchHit,
  SearchRecord,
  Settings,
  SetupProfile,
  SetupStatus,
  SettingsPatch,
  ShareConnection,
  ShareEntry,
  SharePreview,
  ShareRequest,
  ShareResult,
  SourceAggregate,
  StartMeetingBody,
  Stats,
  Summary,
  ToolApproval,
  ToolGrant,
  WorkItem,
} from "./types";

export const TOKEN_KEY = "lumi.token";
export const THEME_KEY = "lumi.theme";
export const DEMO_KEY = "lumi.demo";
export const UNAUTHORIZED_EVENT = "lumi:unauthorized";

/** Keys used before the rename to Lumi; moved to the new keys once (see `migrateStorage`). */
export const LEGACY_KEYS: Record<string, string> = { "meetmind.token": TOKEN_KEY, "meetmind.theme": THEME_KEY };

/**
 * Move values saved under the old `meetmind.*` keys to `lumi.*` (a value already saved under the new key
 * wins). Safe to call more than once; never throws (private mode, blocked storage).
 */
export function migrateStorage(store: Storage | undefined = typeof localStorage === "undefined" ? undefined : localStorage): void {
  if (!store) return;
  try {
    for (const [oldKey, newKey] of Object.entries(LEGACY_KEYS)) {
      const v = store.getItem(oldKey);
      if (v === null) continue;
      if (store.getItem(newKey) === null) store.setItem(newKey, v);
      store.removeItem(oldKey);
    }
  } catch {
    /* storage unavailable */
  }
}

export const getToken = (): string => {
  try {
    migrateStorage();
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
};
export const setToken = (t: string): void => {
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
};

/** Demo mode: build-time `VITE_DEMO=1`, or `?demo=1` in the URL (remembered for the tab, `?demo=0` turns it off). */
export function isDemo(): boolean {
  if (import.meta.env.VITE_DEMO === "1") return true;
  if (typeof window === "undefined") return false;
  const q = new URLSearchParams(window.location.search).get("demo");
  try {
    if (q === "1") sessionStorage.setItem(DEMO_KEY, "1");
    if (q === "0") sessionStorage.removeItem(DEMO_KEY);
    return sessionStorage.getItem(DEMO_KEY) === "1";
  } catch {
    return q === "1";
  }
}

export class ApiError extends Error {
  readonly status: number;
  /** The parsed `detail` of the error body, when the server sent JSON (e.g. 409 `{"current": Artifact}`). */
  readonly detail: unknown;
  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

/** True for a 409 "someone else changed it" answer. */
export function isConflict(e: unknown): e is ApiError {
  return e instanceof ApiError && e.status === 409;
}

/** True when the server does not implement the endpoint (older backend). */
export function isUnsupported(e: unknown): boolean {
  return e instanceof ApiError && (e.status === 404 || e.status === 405 || e.status === 501);
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message || `Request failed (${e.status})`;
  if (e instanceof Error) return e.message;
  return String(e);
}

type Body = FormData | object | undefined;
interface RequestOptions {
  body?: Body;
  /** Return a Blob instead of parsing JSON. */
  raw?: boolean;
  /** Skip the Authorization header (e.g. /api/auth/status). */
  noAuth?: boolean;
}

function detailMessage(j: unknown, fallback: string): string {
  if (j && typeof j === "object" && "detail" in j) {
    const d = (j as { detail: unknown }).detail;
    if (typeof d === "string") return d;
    if (d && typeof d === "object") {
      const o = d as Record<string, unknown>;
      if (typeof o.message === "string") return o.message;
      if ("current" in o) return "Someone changed this in the meantime.";
    }
    return JSON.stringify(d);
  }
  return fallback;
}

export async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  if (isDemo()) {
    const { demoRequest } = await import("./demo/server");
    return (await demoRequest(method, path, opts.body)) as T;
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = getToken();
  if (token && !opts.noAuth) headers.Authorization = `Bearer ${token}`;
  let payload: BodyInit | undefined;
  if (opts.body instanceof FormData) payload = opts.body;
  else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: payload });
  } catch {
    throw new ApiError(0, "Cannot reach the Lumi server. Is it running?");
  }
  if (!res.ok) {
    let msg = res.statusText || `HTTP ${res.status}`;
    let detail: unknown;
    try {
      const j: unknown = await res.json();
      msg = detailMessage(j, msg);
      if (j && typeof j === "object" && "detail" in j) detail = (j as { detail: unknown }).detail;
    } catch {
      /* not JSON */
    }
    if (res.status === 401) window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
    throw new ApiError(res.status, msg, detail);
  }
  if (opts.raw) return (await res.blob()) as T;
  if (res.status === 204) return undefined as T;
  const type = res.headers.get("content-type") ?? "";
  // 202 Accepted (e.g. POST /api/setup/install) may come without a body.
  if (res.status === 202 && !type.includes("json")) return undefined as T;
  // A server that serves the SPA for unknown paths answers HTML: treat that as "endpoint not available".
  if (!type.includes("json")) throw new ApiError(404, `${path} is not available on this server`);
  return (await res.json()) as T;
}

function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : "";
}

const enc = encodeURIComponent;

export const api = {
  // auth
  authStatus: () => request<AuthStatus>("GET", "/api/auth/status", { noAuth: true }),
  login: (password: string) => request<LoginResult>("POST", "/api/auth/login", { body: { password }, noAuth: true }),

  // system
  health: () => request<Health>("GET", "/api/health"),
  config: () => request<PublicConfig>("GET", "/api/config"),
  stats: () => request<Stats>("GET", "/api/stats"),

  // meetings
  meetings: () => request<Meeting[]>("GET", "/api/meetings"),
  meeting: (id: string) => request<MeetingDetail>("GET", `/api/meetings/${enc(id)}`),
  detect: (url: string) => request<{ url: string; platform: string }>("GET", `/api/meetings/detect${qs({ url })}`),
  start: (body: StartMeetingBody) => request<Meeting>("POST", "/api/meetings", { body }),
  startTest: (platform: "meet" | "teams", botName = "") =>
    request<Meeting>("POST", `/api/meetings/test${qs({ platform, bot_name: botName })}`),
  stop: (id: string) => request<{ stopping: boolean }>("POST", `/api/meetings/${enc(id)}/stop`),
  remove: (id: string) => request<{ deleted: boolean }>("DELETE", `/api/meetings/${enc(id)}`),
  ask: (id: string, question: string, broadcast: boolean) =>
    request<AskResult>("POST", `/api/meetings/${enc(id)}/ask`, { body: { question, broadcast } }),
  simulate: (id: string, body: { say?: string; chat?: string; sender?: string }) =>
    request<Record<string, unknown>>("POST", `/api/meetings/${enc(id)}/simulate`, { body }),
  regenerateSummary: (id: string) => request<Summary>("POST", `/api/meetings/${enc(id)}/summary`),
  approve: (id: string, iid: number, opts: { chat: boolean; voice: boolean }) =>
    request<Interaction>("POST", `/api/meetings/${enc(id)}/interactions/${iid}/approve`, { body: opts }),
  dismiss: (id: string, iid: number) =>
    request<Interaction>("POST", `/api/meetings/${enc(id)}/interactions/${iid}/dismiss`),
  deleteMemory: (id: string) => request<{ deleted: boolean }>("DELETE", `/api/meetings/${enc(id)}/memory`),
  deleteAllData: () => request<{ deleted_meetings: number }>("DELETE", "/api/data?confirm=true"),
  exportUrl: (id: string, format: ExportFormat) => {
    const t = getToken();
    return `/api/meetings/${enc(id)}/export${qs({ format, token: t })}`;
  },
  exportFile: (id: string, format: ExportFormat) =>
    request<Blob>("GET", `/api/meetings/${enc(id)}/export${qs({ format })}`, { raw: true }),

  // v3: notes, action items, recap
  saveNotes: (id: string, notes: string) => request<Meeting>("PUT", `/api/meetings/${enc(id)}/notes`, { body: { notes } }),
  unlockNotes: (id: string) => request<Meeting>("POST", `/api/meetings/${enc(id)}/notes/unlock`),
  saveActionItems: (id: string, items: WorkItem[]) =>
    request<{ items: WorkItem[] }>("PUT", `/api/meetings/${enc(id)}/action-items`, { body: { items } }),
  recap: (id: string, post: boolean) => request<{ text: string; posted: boolean }>("POST", `/api/meetings/${enc(id)}/recap`, { body: { post } }),

  // v3: docs and whiteboards
  artifacts: async (id: string) => {
    const r = await request<{ artifacts: Artifact[] } | Artifact[]>("GET", `/api/meetings/${enc(id)}/artifacts`);
    return Array.isArray(r) ? r : (r?.artifacts ?? []);
  },
  createArtifact: (id: string, body: { kind: ArtifactKind; request: string; title?: string }) =>
    request<Artifact | undefined>("POST", `/api/meetings/${enc(id)}/artifacts`, { body }),
  artifact: (aid: string) => request<Artifact>("GET", `/api/artifacts/${enc(aid)}`),
  /** `version` must match the stored one, else ApiError 409 with the current artifact in `detail.current`. */
  updateArtifact: (aid: string, body: { title?: string; content?: Artifact["content"]; version: number }) =>
    request<Artifact>("PUT", `/api/artifacts/${enc(aid)}`, { body }),
  deleteArtifact: (aid: string) => request<void>("DELETE", `/api/artifacts/${enc(aid)}`),
  reviseArtifact: (aid: string, req: string) => request<Artifact | undefined>("POST", `/api/artifacts/${enc(aid)}/revise`, { body: { request: req } }),

  // v3: tool approvals
  toolApprovals: async (id: string) => {
    const r = await request<ToolApproval[] | { approvals: ToolApproval[] }>("GET", `/api/meetings/${enc(id)}/tool-approvals`);
    return Array.isArray(r) ? r : (r?.approvals ?? []);
  },
  decideToolApproval: (id: string, approvalId: string, decision: ToolGrant) =>
    request<{ approval: ToolApproval }>("POST", `/api/meetings/${enc(id)}/tool-approvals/${enc(approvalId)}`, { body: { decision } }),

  // v4: email recap, search across meetings, the signed-in account (managed by the desktop app)
  recapEmail: (id: string) => request<RecapEmail>("GET", `/api/meetings/${enc(id)}/recap-email`),
  search: async (q: string, limit = 50) => {
    const r = await request<{ results: SearchHit[] } | SearchHit[]>("GET", `/api/search${qs({ q, limit })}`);
    return Array.isArray(r) ? r : (r?.results ?? []);
  },
  account: () => request<AccountStatus>("GET", "/api/account"),

  // sharing: preview first, then send (nothing is shared automatically)
  shareConnections: async () => (await request<{ connections: ShareConnection[] }>("GET", "/api/sharing/connections")).connections,
  connectShare: (provider: string, values: Record<string, string>) =>
    request<ShareConnection>("PUT", `/api/sharing/connections/${enc(provider)}`, { body: { values } }),
  disconnectShare: (provider: string) => request<void>("DELETE", `/api/sharing/connections/${enc(provider)}`),
  testShare: (provider: string) => request<{ ok: boolean; message: string }>("POST", `/api/sharing/connections/${enc(provider)}/test`),
  sharePreview: (id: string, body: ShareRequest) => request<SharePreview>("POST", `/api/meetings/${enc(id)}/share/preview`, { body }),
  share: (id: string, body: ShareRequest) => request<ShareResult>("POST", `/api/meetings/${enc(id)}/share`, { body }),
  shareHistory: async (id: string) => (await request<{ shares: ShareEntry[] }>("GET", `/api/meetings/${enc(id)}/shares`)).shares,

  // v3: asking about past meetings
  askMemory: (body: { question: string; meeting_ids?: string[]; days?: number }) =>
    request<MemoryAnswer>("POST", "/api/memory/ask", { body }),

  // intelligence
  searches: (p: { meeting_id?: string; limit?: number } = {}) =>
    request<SearchRecord[]>("GET", `/api/searches${qs({ limit: 50, ...p })}`),
  sources: (p: { meeting_id?: string; limit?: number } = {}) =>
    request<SourceAggregate[]>("GET", `/api/sources${qs({ limit: 100, ...p })}`),
  activity: (p: { meeting_id?: string; limit?: number } = {}) =>
    request<Activity[]>("GET", `/api/activity${qs({ limit: 100, ...p })}`),

  // settings & models
  settings: () => request<Settings>("GET", "/api/settings"),
  saveSettings: (patch: SettingsPatch) => request<Settings>("PUT", "/api/settings", { body: patch }),
  models: () => request<Models>("GET", "/api/models"),
  pullModel: (name: string) => request<{ started: boolean }>("POST", "/api/models/pull", { body: { name } }),

  // v2: companion (meeting detections and join permissions)
  detections: (active = false) => request<Detection[]>("GET", `/api/companion/detections${qs({ active: active || undefined })}`),
  respondDetection: (id: string, body: DetectionResponse) =>
    request<DetectionResult>("POST", `/api/companion/detections/${enc(id)}/respond`, { body }),
  calendar: () => request<CalendarStatus>("GET", "/api/companion/calendar"),
  setEventChoice: (key: string, lumi: EventChoice) =>
    request<unknown>("PUT", `/api/companion/calendar/events/${enc(key)}`, { body: { lumi } }),

  // v2: first-run setup (model downloads are done by the app)
  setupStatus: () => request<SetupStatus>("GET", "/api/setup/status"),
  setupInstall: (body: { components?: string[]; profile?: SetupProfile } = {}) =>
    request<{ started?: boolean }>("POST", "/api/setup/install", { body }),
  setupCancel: () => request<unknown>("POST", "/api/setup/cancel"),

  // playground (existing assistant endpoints)
  playAsk: (question: string, force_search: boolean) =>
    request<AskResult>("POST", "/api/assistant/ask", { body: { question, force_search } }),
  translate: (text: string, target: string) =>
    request<{ translation: string }>("POST", "/api/assistant/translate", { body: { text, target } }),
  speak: (text: string) => request<Blob>("POST", "/api/assistant/speak", { body: { text }, raw: true }),
  transcribe: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<{ text: string; language: string; seconds: number; latency_ms: number }>("POST", "/api/assistant/transcribe", { body: fd });
  },
};

export function wsUrl(meeting = "*"): string {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/api/ws${qs({ meeting, token: getToken() })}`;
}
