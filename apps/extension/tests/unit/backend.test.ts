import { describe, expect, it, vi } from "vitest";
import { BackendError, createSession, sessionBody, streamUrl, testConnection } from "../../src/shared/backend";
import { DEFAULT_SETTINGS as BASE } from "../../src/shared/settings";

// a team address (Lumi on this computer is reached through pairing instead)
const DEFAULT_SETTINGS = { ...BASE, backendUrl: "http://localhost:8000" };
import { canonicalMeetUrl, meetingCodeFromUrl } from "../../src/shared/state";

function fakeFetch(routes: Record<string, (init: RequestInit) => Response | Promise<Response>>) {
  return vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    const path = new URL(String(url)).pathname;
    const h = routes[path];
    if (!h) throw new TypeError("Failed to fetch");
    return h(init);
  }) as unknown as typeof fetch;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("backend client", () => {
  it("builds the stream URL with the token", () => {
    expect(streamUrl({ backendUrl: "http://localhost:8000", apiToken: "a b" }, "m 1")).toBe("ws://localhost:8000/api/extension/sessions/m%201/stream?token=a+b");
    expect(streamUrl({ backendUrl: "https://mm.example.com", apiToken: "" }, "x")).toBe("wss://mm.example.com/api/extension/sessions/x/stream");
  });

  it("reports an unreachable backend", async () => {
    const r = await testConnection(DEFAULT_SETTINGS, fakeFetch({}));
    expect(r.reachable).toBe(false);
  });

  it("reports reachable + no auth", async () => {
    const r = await testConnection(DEFAULT_SETTINGS, fakeFetch({
      "/api/health": () => json({ ok: true, version: "1.0.0" }),
      "/api/auth/status": () => json({ auth_required: false, password_login: false }),
    }));
    expect(r).toMatchObject({ reachable: true, version: "1.0.0", authRequired: false, authOk: true });
  });

  it("checks the token when auth is required", async () => {
    const routes = {
      "/api/health": () => json({ ok: true }),
      "/api/auth/status": () => json({ auth_required: true, password_login: true }),
      "/api/config": (init: RequestInit) => (new Headers(init.headers).get("Authorization") === "Bearer good" ? json({}) : json({ detail: "no" }, 401)),
    };
    expect((await testConnection({ ...DEFAULT_SETTINGS, apiToken: "good" }, fakeFetch(routes))).authOk).toBe(true);
    expect((await testConnection({ ...DEFAULT_SETTINGS, apiToken: "bad" }, fakeFetch(routes))).authOk).toBe(false);
    expect((await testConnection({ ...DEFAULT_SETTINGS, apiToken: "" }, fakeFetch(routes))).authOk).toBe(false);
  });

  it("creates a session with the contract body and maps 401 to an auth error", async () => {
    let body: unknown;
    const f = fakeFetch({
      "/api/extension/sessions": (init) => {
        body = JSON.parse(String(init.body));
        return json({ id: "m1", title: "Sync", mode: "extension", status: "in_meeting" });
      },
    });
    const s = { ...DEFAULT_SETTINGS, translateTo: "fr" };
    const m = await createSession({ backendUrl: s.backendUrl, apiToken: "" }, sessionBody(s, "https://meet.google.com/abc-defg-hij", "Sync"), f);
    expect(m.id).toBe("m1");
    expect(body).toEqual({
      meeting_url: "https://meet.google.com/abc-defg-hij",
      title: "Sync",
      bot_name: "Lumi",
      response_policy: "suggest",
      voice_replies: false,
      chat_replies: true,
      translate_to: "fr",
    });
    const denied = fakeFetch({ "/api/extension/sessions": () => json({ detail: "bad token" }, 401) });
    await expect(createSession({ backendUrl: s.backendUrl, apiToken: "x" }, sessionBody(s, "u"), denied)).rejects.toMatchObject({ kind: "auth" } satisfies Partial<BackendError>);
  });
});

describe("Meet URL helpers", () => {
  it("extracts meeting codes", () => {
    expect(meetingCodeFromUrl("https://meet.google.com/abc-defg-hij?authuser=0")).toBe("abc-defg-hij");
    expect(meetingCodeFromUrl("https://meet.google.com/")).toBeNull();
    expect(meetingCodeFromUrl("https://meet.google.com/landing")).toBeNull();
    expect(canonicalMeetUrl("https://meet.google.com/abc-defg-hij?hl=en#x")).toBe("https://meet.google.com/abc-defg-hij");
  });
});
