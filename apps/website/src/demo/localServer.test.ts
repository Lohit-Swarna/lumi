import { describe, expect, it, vi } from "vitest";
import { askLocalServer, detectLocalServer, normalizeAnswer, safeHttpUrl, type FetchLike } from "./localServer";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("detectLocalServer", () => {
  it("reports online with health details", async () => {
    const f = vi.fn<FetchLike>(async () =>
      json({ ok: true, version: "1.0.0", llm: { backend: "ollama", model: "qwen3:4b", ok: true }, search: { ok: true } }),
    );
    const r = await detectLocalServer("http://localhost:8000/", { fetchImpl: f });
    expect(f).toHaveBeenCalledWith("http://localhost:8000/api/health", expect.objectContaining({ method: "GET" }));
    expect(r).toEqual({ status: "online", health: { ok: true, version: "1.0.0", llm: "ollama / qwen3:4b", search: true } });
  });

  it("treats a CORS or connection failure as offline/network", async () => {
    const f: FetchLike = async () => {
      throw new TypeError("Failed to fetch");
    };
    expect(await detectLocalServer("http://localhost:8000", { fetchImpl: f })).toEqual({ status: "offline", reason: "network" });
  });

  it("times out quickly", async () => {
    const f: FetchLike = (_u, init) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
      });
    const started = Date.now();
    const r = await detectLocalServer("http://localhost:8000", { fetchImpl: f, timeoutMs: 50 });
    expect(r).toEqual({ status: "offline", reason: "timeout" });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("recognises a token-protected server", async () => {
    const f: FetchLike = async () => json({ detail: "unauthorized" }, 401);
    expect(await detectLocalServer("http://localhost:8000", { fetchImpl: f })).toEqual({ status: "auth_required" });
  });

  it("reports other HTTP errors", async () => {
    const f: FetchLike = async () => json({}, 502);
    expect(await detectLocalServer("http://localhost:8000", { fetchImpl: f })).toEqual({
      status: "offline",
      reason: "http",
      httpStatus: 502,
    });
  });

  it("sends the bearer token when given", async () => {
    const f = vi.fn<FetchLike>(async () => json({ ok: true }));
    await detectLocalServer("http://localhost:8000", { fetchImpl: f, token: "abc" });
    const init = f.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer abc");
  });
});

describe("askLocalServer", () => {
  it("posts the question and normalises the answer", async () => {
    const f = vi.fn<FetchLike>(async () =>
      json({
        answer: "Paris [1].",
        spoken: "Paris.",
        sources: [{ index: 1, title: "France", url: "https://en.wikipedia.org/wiki/France", domain: "en.wikipedia.org", snippet: "s", score: 0.9 }],
        used_search: true,
        action: "answer",
        latency_ms: 1234,
        error: null,
      }),
    );
    const r = await askLocalServer("http://localhost:8000", "Capital of France?", { fetchImpl: f });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("http://localhost:8000/api/assistant/ask");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ question: "Capital of France?" });
    expect(r.answer).toBe("Paris [1].");
    expect(r.usedSearch).toBe(true);
    expect(r.latencyMs).toBe(1234);
    expect(r.sources[0]).toMatchObject({ index: 1, domain: "en.wikipedia.org", score: 0.9 });
  });

  it("throws readable errors", async () => {
    await expect(askLocalServer("http://x", "q", { fetchImpl: async () => json({}, 401) })).rejects.toThrow(/token/);
    await expect(askLocalServer("http://x", "q", { fetchImpl: async () => json({}, 500) })).rejects.toThrow(/HTTP 500/);
    await expect(
      askLocalServer("http://x", "q", {
        fetchImpl: async () => {
          throw new TypeError("Failed to fetch");
        },
      }),
    ).rejects.toThrow(/reach/);
    await expect(askLocalServer("http://x", "q", { fetchImpl: async () => json({ nope: 1 }) })).rejects.toThrow(/unexpected/);
  });
});

describe("sanitising", () => {
  it("drops non-http links", () => {
    expect(safeHttpUrl("javascript:alert(1)")).toBe("");
    expect(safeHttpUrl("https://example.com/a")).toBe("https://example.com/a");
    const r = normalizeAnswer({ answer: "x", sources: [{ url: "javascript:alert(1)", title: "" }] });
    expect(r.sources[0]!.url).toBe("");
  });
});
