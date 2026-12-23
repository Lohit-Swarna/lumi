/**
 * Optional "Try with my local server": talk to a MeetMind AI backend the visitor runs themselves.
 * Contract: docs/architecture/interfaces.md (GET /api/health, POST /api/assistant/ask).
 * Nothing is sent anywhere else, and nothing is faked: when the server cannot be reached we say so.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HealthInfo {
  ok: boolean;
  version: string | null;
  llm: string | null;
  search: boolean | null;
}

export type Detection =
  | { status: "online"; health: HealthInfo }
  | { status: "auth_required" }
  | { status: "offline"; reason: "timeout" | "network" | "http"; httpStatus?: number };

export interface LiveSource {
  index: number;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  score: number | null;
}

export interface LiveAnswer {
  answer: string;
  sources: LiveSource[];
  usedSearch: boolean;
  latencyMs: number | null;
  error: string | null;
}

function withTimeout(ms: number): { signal: AbortSignal; done: () => void } {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), ms);
  return { signal: ctrl.signal, done: () => clearTimeout(id) };
}

function authHeaders(token?: string): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function isAbort(e: unknown): boolean {
  return typeof e === "object" && e !== null && "name" in e && (e as { name: string }).name === "AbortError";
}

/**
 * Check whether a backend answers on `baseUrl`. A CORS refusal, a refused connection and a blocked
 * private-network request all look the same from a web page (a TypeError), so they share "network".
 */
export async function detectLocalServer(
  baseUrl: string,
  opts: { timeoutMs?: number; token?: string; fetchImpl?: FetchLike } = {},
): Promise<Detection> {
  const f = opts.fetchImpl ?? ((i, init) => fetch(i, init));
  const t = withTimeout(opts.timeoutMs ?? 1500);
  try {
    const res = await f(`${baseUrl.replace(/\/$/, "")}/api/health`, {
      method: "GET",
      signal: t.signal,
      headers: authHeaders(opts.token),
      credentials: "omit",
      cache: "no-store",
    });
    if (res.status === 401 || res.status === 403) return { status: "auth_required" };
    if (!res.ok) return { status: "offline", reason: "http", httpStatus: res.status };
    const body: unknown = await res.json().catch(() => ({}));
    return { status: "online", health: parseHealth(body) };
  } catch (e) {
    return { status: "offline", reason: isAbort(e) ? "timeout" : "network" };
  } finally {
    t.done();
  }
}

export function parseHealth(body: unknown): HealthInfo {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const llm = b.llm && typeof b.llm === "object" ? (b.llm as Record<string, unknown>) : null;
  const search = b.search && typeof b.search === "object" ? (b.search as Record<string, unknown>) : null;
  const llmName = llm ? [llm.backend, llm.model].filter((x) => typeof x === "string" && x).join(" / ") : "";
  return {
    ok: b.ok === true,
    version: typeof b.version === "string" ? b.version : null,
    llm: llmName || null,
    search: search ? search.ok === true : null,
  };
}

/** Ask the local backend a question. Throws an Error with a readable message on failure. */
export async function askLocalServer(
  baseUrl: string,
  question: string,
  opts: { token?: string; timeoutMs?: number; fetchImpl?: FetchLike } = {},
): Promise<LiveAnswer> {
  const f = opts.fetchImpl ?? ((i, init) => fetch(i, init));
  const t = withTimeout(opts.timeoutMs ?? 120_000);
  let res: Response;
  try {
    res = await f(`${baseUrl.replace(/\/$/, "")}/api/assistant/ask`, {
      method: "POST",
      signal: t.signal,
      headers: { "Content-Type": "application/json", ...authHeaders(opts.token) },
      body: JSON.stringify({ question }),
      credentials: "omit",
    });
  } catch (e) {
    t.done();
    throw new Error(isAbort(e) ? "The server took too long to answer." : "Could not reach the server.");
  }
  t.done();
  if (res.status === 401 || res.status === 403) throw new Error("The server requires an API token.");
  if (!res.ok) throw new Error(`The server answered with HTTP ${res.status}.`);
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.answer !== "string") throw new Error("The server sent an unexpected response.");
  return normalizeAnswer(body);
}

export function normalizeAnswer(body: Record<string, unknown>): LiveAnswer {
  const raw = Array.isArray(body.sources) ? body.sources : [];
  const sources: LiveSource[] = raw
    .filter((s): s is Record<string, unknown> => !!s && typeof s === "object")
    .map((s, i) => {
      const url = typeof s.url === "string" ? s.url : "";
      return {
        index: typeof s.index === "number" ? s.index : i + 1,
        title: typeof s.title === "string" && s.title ? s.title : url,
        url: safeHttpUrl(url),
        domain: typeof s.domain === "string" && s.domain ? s.domain : hostOf(url),
        snippet: typeof s.snippet === "string" ? s.snippet : "",
        score: typeof s.score === "number" ? s.score : null,
      };
    });
  return {
    answer: String(body.answer ?? ""),
    sources,
    usedSearch: body.used_search === true,
    latencyMs: typeof body.latency_ms === "number" ? body.latency_ms : null,
    error: typeof body.error === "string" && body.error ? body.error : null,
  };
}

/** Only http(s) links are rendered as links; anything else (javascript:, data:) becomes "". */
export function safeHttpUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : "";
  } catch {
    return "";
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
