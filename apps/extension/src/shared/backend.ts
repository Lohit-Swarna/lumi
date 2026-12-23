// REST client for the user's own MeetMind backend. No other host is ever contacted.

import type { Meeting } from "./types";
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
  const u = new URL(apiUrl(conn, `/api/extension/sessions/${encodeURIComponent(meetingId)}/stream`));
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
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
    throw new BackendError("auth", "The backend rejected the API token. Set the token in MeetMind settings.", res.status);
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
