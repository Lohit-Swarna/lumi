// REST client for the user's own Lumi backend. No other host is ever contacted.

import type { ApprovalDecision, Detection, DetectionResult, Meeting } from "./types";
import type { Settings } from "./settings";

export type BackendErrorKind = "network" | "auth" | "not_found" | "http" | "config";

export class BackendError extends Error {
  constructor(
    public kind: BackendErrorKind,
    message: string,
    public status = 0,
  ) {
    super(message);
    this.name = "BackendError";
  }
}

export interface Conn {
  backendUrl: string;
  apiToken: string;
}

export function apiUrl(conn: Conn, path: string): string {
  return `${conn.backendUrl}${path}`;
}

/** ws(s):// URL of the extension stream, token as a query parameter (contract: WebSockets take ?token=). */
export function streamUrl(conn: Conn, meetingId: string): string {
  return wsUrlFor(conn, `/api/extension/sessions/${encodeURIComponent(meetingId)}/stream`)!;
}

/**
 * ws(s):// URL for a stream path the backend handed out (`stream_url` of a detection answer). A relative path
 * is resolved against the backend URL; an absolute URL must point at the backend's own host, otherwise the
 * result is null, so audio never goes anywhere but the configured backend.
 */
export function wsUrlFor(conn: Conn, pathOrUrl: string): string | null {
  let u: URL;
  let base: URL;
  try {
    base = new URL(conn.backendUrl);
    u = /^[a-z][a-z0-9+.-]*:\/\//i.test(pathOrUrl) ? new URL(pathOrUrl) : new URL(apiUrl(conn, pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`));
  } catch {
    return null;
  }
  if (u.host !== base.host) return null;
  u.protocol = u.protocol === "https:" || u.protocol === "wss:" ? "wss:" : "ws:";
  if (conn.apiToken) u.searchParams.set("token", conn.apiToken);
  return u.toString();
}

async function request<T>(
  conn: Conn,
  path: string,
  init: RequestInit & { timeoutMs?: number; auth?: boolean } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const { timeoutMs = 8000, auth = true, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (auth && conn.apiToken) headers.set("Authorization", `Bearer ${conn.apiToken}`);
  if (rest.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetchImpl(apiUrl(conn, path), { ...rest, headers, signal: ctrl.signal, credentials: "omit" });
  } catch (e) {
    throw new BackendError("network", `Cannot reach the backend at ${conn.backendUrl}`);
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401 || res.status === 403) {
    throw new BackendError("auth", "The backend rejected the API token. Set the token in Lumi settings.", res.status);
  }
  if (res.status === 404) throw new BackendError("not_found", `Not found: ${path}`, 404);
  if (!res.ok) {
    let detail = "";
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      /* ignore */
    }
    throw new BackendError("http", detail || `Backend error ${res.status}`, res.status);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface Health {
  ok?: boolean;
  version?: string;
  [k: string]: unknown;
}

export interface AuthStatus {
  auth_required: boolean;
  password_login: boolean;
}

export interface ConnectionReport {
  reachable: boolean;
  version?: string;
  authRequired?: boolean;
  /** true: token accepted (or not needed); false: token missing or rejected; undefined: unknown. */
  authOk?: boolean;
  error?: string;
}

/** /api/health + /api/auth/status, and a token check against /api/config when auth is required. */
export async function testConnection(s: Pick<Settings, "backendUrl" | "apiToken">, fetchImpl: typeof fetch = fetch): Promise<ConnectionReport> {
  const conn = { backendUrl: s.backendUrl, apiToken: s.apiToken };
  let health: Health;
  try {
    health = await request<Health>(conn, "/api/health", { timeoutMs: 6000 }, fetchImpl);
  } catch (e) {
    const err = e as BackendError;
    if (err.kind === "auth") {
      // health itself behind auth: reachable, token wrong
      return { reachable: true, authRequired: true, authOk: false, error: err.message };
    }
    return { reachable: false, error: err.message };
  }
  const report: ConnectionReport = { reachable: true, version: typeof health.version === "string" ? health.version : undefined };
  try {
    const st = await request<AuthStatus>(conn, "/api/auth/status", { auth: false, timeoutMs: 6000 }, fetchImpl);
    report.authRequired = !!st.auth_required;
  } catch {
    report.authRequired = undefined;
  }
  if (report.authRequired === false) {
    report.authOk = true;
    return report;
  }
  if (!conn.apiToken && report.authRequired) {
    report.authOk = false;
    report.error = "The backend requires an API token.";
    return report;
  }
  try {
    await request(conn, "/api/config", { timeoutMs: 6000 }, fetchImpl);
    report.authOk = true;
  } catch (e) {
    const err = e as BackendError;
    report.authOk = err.kind === "auth" ? false : undefined;
    if (err.kind === "auth") report.error = err.message;
  }
  return report;
}

export interface CreateSessionBody {
  meeting_url: string;
  title?: string;
  bot_name?: string;
  language?: string;
  translate_to?: string;
  response_policy?: Settings["responsePolicy"];
  voice_replies?: boolean;
  chat_replies?: boolean;
}

export function sessionBody(s: Settings, meetingUrl: string, title?: string): CreateSessionBody {
  const body: CreateSessionBody = {
    meeting_url: meetingUrl,
    bot_name: s.botName,
    response_policy: s.responsePolicy,
    voice_replies: s.voiceReplies,
    chat_replies: s.chatReplies,
  };
  if (title) body.title = title;
  if (s.spokenLanguage) body.language = s.spokenLanguage;
  if (s.translateTo) body.translate_to = s.translateTo;
  return body;
}

export function createSession(conn: Conn, body: CreateSessionBody, fetchImpl: typeof fetch = fetch): Promise<Meeting> {
  return request<Meeting>(conn, "/api/extension/sessions", { method: "POST", body: JSON.stringify(body), timeoutMs: 15000 }, fetchImpl);
}

export function stopMeeting(conn: Conn, meetingId: string, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  return request(conn, `/api/meetings/${encodeURIComponent(meetingId)}/stop`, { method: "POST" }, fetchImpl);
}

export function getMeeting(conn: Conn, meetingId: string, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  return request(conn, `/api/meetings/${encodeURIComponent(meetingId)}`, { timeoutMs: 5000 }, fetchImpl);
}

export function approveInteraction(conn: Conn, meetingId: string, iid: number, opts: { chat: boolean; voice: boolean }, fetchImpl: typeof fetch = fetch) {
  return request(conn, `/api/meetings/${encodeURIComponent(meetingId)}/interactions/${iid}/approve`, { method: "POST", body: JSON.stringify(opts) }, fetchImpl);
}

export function dismissInteraction(conn: Conn, meetingId: string, iid: number, fetchImpl: typeof fetch = fetch) {
  return request(conn, `/api/meetings/${encodeURIComponent(meetingId)}/interactions/${iid}/dismiss`, { method: "POST" }, fetchImpl);
}

/** v3: answer a web-search approval (once | meeting | always | deny). */
export function answerToolApproval(conn: Conn, meetingId: string, approvalId: string, decision: ApprovalDecision, fetchImpl: typeof fetch = fetch) {
  return request(
    conn,
    `/api/meetings/${encodeURIComponent(meetingId)}/tool-approvals/${encodeURIComponent(approvalId)}`,
    { method: "POST", body: JSON.stringify({ decision }) },
    fetchImpl,
  );
}

// ------------------------------------------------------------------ v2: companion (meeting detections)

export interface DetectionReport {
  source: "extension";
  app: "google_meet";
  url: string;
  title?: string;
  started_at?: string;
}

/** Tell the backend a meeting started in this browser; it answers with what Lumi should do (the decision). */
export function reportDetection(conn: Conn, body: DetectionReport, fetchImpl: typeof fetch = fetch): Promise<Detection> {
  return request<Detection>(conn, "/api/companion/detections", { method: "POST", body: JSON.stringify(body), timeoutMs: 6000 }, fetchImpl);
}

export function listDetections(conn: Conn, active = false, fetchImpl: typeof fetch = fetch): Promise<Detection[]> {
  return request<Detection[]>(conn, `/api/companion/detections${active ? "?active=true" : ""}`, { timeoutMs: 5000 }, fetchImpl);
}

export function respondDetection(
  conn: Conn,
  id: string,
  body: { action: "join" | "decline"; mode?: "listen_local" | "participant_bot" },
  fetchImpl: typeof fetch = fetch,
): Promise<DetectionResult> {
  return request<DetectionResult>(conn, `/api/companion/detections/${encodeURIComponent(id)}/respond`, { method: "POST", body: JSON.stringify(body), timeoutMs: 15000 }, fetchImpl);
}
