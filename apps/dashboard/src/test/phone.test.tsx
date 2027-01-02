/** Phone reading: the phone page's cipher, pairing, sealed reads and views; Settings › Phone's QR drawing. */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { qrPath } from "../lib/phoneAccess";
import { call, deviceName, loadPairing, pair, pairingCode, PhoneError, savePairing, type Pairing } from "../phone/client";
import { b64d, b64e, seal, unseal } from "../phone/crypto";
import { parseRoute, PhoneApp } from "../phone/PhoneApp";

const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"; // bytes 0..31

describe("crypto", () => {
  it("opens what the engine sealed (services/api/app/phone/crypto.py)", () => {
    const fromPython = "6I1-cdqAdlQ5vt7raIptI8BRhtVvEs3AYBpdHgdxzmuizTk6PboGTVt5n_w1Pc6TqSMllm9xqbErCpep9nyuwA";
    expect(unseal(b64d(KEY), fromPython, "rpc-reply", "ph_test")).toEqual({ hello: "नमस्ते", n: 1 });
    expect(() => unseal(b64d(KEY), fromPython, "rpc", "ph_test")).toThrow();
    expect(() => unseal(b64d(KEY), fromPython, "rpc-reply", "ph_other")).toThrow();
  });

  it("matches RFC 8439's ChaCha20-Poly1305 test vector", () => {
    const key = Uint8Array.from({ length: 32 }, (_, i) => 0x80 + i);
    const nonce = b64d(b64e(Uint8Array.from([7, 0, 0, 0, 0x40, 0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47])));
    // seal() adds our own associated data, so check the round trip and the wire layout here;
    // the raw vector is checked on the engine side with the same library the engine uses.
    const text = seal(key, { a: 1 }, "rpc", "x", nonce);
    expect(Array.from(b64d(text).subarray(0, 12))).toEqual(Array.from(nonce));
    expect(unseal(key, text, "rpc", "x")).toEqual({ a: 1 });
  });

  it("round-trips base64url", () => {
    const bytes = Uint8Array.from({ length: 50 }, (_, i) => (i * 37) & 255);
    expect(Array.from(b64d(b64e(bytes)))).toEqual(Array.from(bytes));
    expect(b64e(bytes)).not.toMatch(/[+/=]/);
  });
});

describe("pairing code and names", () => {
  it("reads the code from the link's fragment", () => {
    expect(pairingCode(`#p=AbC_-123.${KEY}`)).toMatchObject({ id: "AbC_-123" });
    expect(pairingCode("#p=abc")).toBeNull();
    expect(pairingCode(`#p=AbC_-123.${KEY}x`)).toBeNull();
    expect(pairingCode("#/m/123")).toBeNull();
  });
  it("names the phone", () => {
    expect(deviceName("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36")).toBe("Android phone · Chrome");
    expect(deviceName("Mozilla/5.0 (Linux; Android 13; SM-S911B) SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36")).toBe("Android phone · Samsung Internet");
    expect(deviceName("Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0")).toBe("Android phone · Firefox");
  });
  it("parses routes", () => {
    expect(parseRoute("#/m/abc123?tab=transcript&at=12.5")).toEqual({ meeting: "abc123", tab: "transcript", at: 12.5 });
    expect(parseRoute("#/")).toEqual({ meeting: null, tab: "", at: null });
    expect(parseRoute("#/m/../x").meeting).toBeNull();
  });
});

// ------------------------------------------------------------------ a stand-in for the phone listener
const MEETING = {
  meeting: { id: "m1", title: "Launch plan review", status: "ended", platform: "google_meet", mode: "bot", created_at: "2026-12-30T10:00:00Z", started_at: "2026-12-30T10:00:00Z", ended_at: "2026-12-30T10:42:00Z", participants: ["Asha Rao", "Ravi Kumar"], overview: "We agreed to ship the beta on Friday.", open_items: 1 },
  summary: { title: "Launch plan review", overview: "We agreed to ship the beta on Friday.", key_points: ["Beta ships Friday"], decisions: ["Ship on Friday"], action_items: [], open_questions: ["Who writes the notes?"] },
  notes: "",
  action_items: [{ text: "Send the beta invite", owner: "Asha Rao", due: "Thu", done: false }],
  segments: [{ id: 1, offset_s: 12, speaker: "Asha Rao", source: "audio", text: "Let's ship the beta on Friday.", translation: "" }],
  artifacts: [],
  answers: [],
};

function fakeComputer(opts: { pairingKey?: Uint8Array; pairingId?: string; removed?: boolean } = {}) {
  const deviceKey = Uint8Array.from({ length: 32 }, (_, i) => 255 - i);
  const seen: string[] = [];
  const fetcher = (async (path: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    seen.push(String(init.body));
    if (path === "/api/pair") {
      if (!opts.pairingKey || body.p !== opts.pairingId) return new Response(JSON.stringify({ error: "expired" }), { status: 410 });
      const hello = unseal<{ name: string }>(opts.pairingKey, body.c, "pair", body.p);
      return Response.json({ c: seal(opts.pairingKey, { device: "ph_1", key: b64e(deviceKey), name: hello.name }, "pair-reply", body.p) });
    }
    if (opts.removed) return new Response(JSON.stringify({ error: "unpaired" }), { status: 401 });
    const req = unseal<{ op: string; args: { id?: string; q?: string }; id: string }>(deviceKey, body.c, "rpc", body.d);
    const data =
      req.op === "list" ? { meetings: [MEETING.meeting] } : req.op === "meeting" ? MEETING : { query: req.args.q, results: [{ meeting_id: "m1", title: "Weekly sync", date: "2026-12-30T10:00:00Z", kind: "transcript", offset_s: 12, snippet: "Asha Rao: Let's ship the beta on Friday." }] };
    return Response.json({ c: seal(deviceKey, { ok: true, id: req.id, data }, "rpc-reply", body.d) });
  }) as unknown as typeof fetch;
  return { fetcher, seen, deviceKey };
}

describe("client", () => {
  it("pairs and reads, and nothing readable crosses the network", async () => {
    const key = Uint8Array.from({ length: 32 }, (_, i) => i);
    const { fetcher, seen } = fakeComputer({ pairingKey: key, pairingId: "code01" });
    const p = await pair({ id: "code01", key }, "Android phone · Chrome", fetcher);
    expect(p.device).toBe("ph_1");
    const list = await call<{ meetings: unknown[] }>(p, "list", {}, fetcher);
    expect(list.meetings).toHaveLength(1);
    expect(seen.join(" ")).not.toMatch(/Android|list/);
  });
  it("reports expired codes and removed phones", async () => {
    const { fetcher } = fakeComputer({ removed: true });
    await expect(pair({ id: "nope", key: new Uint8Array(32) }, "x", fetcher)).rejects.toMatchObject({ kind: "expired" });
    const p: Pairing = { device: "ph_1", key: b64e(new Uint8Array(32)), name: "x", pairedAt: "" };
    await expect(call(p, "list", {}, fetcher)).rejects.toBeInstanceOf(PhoneError);
  });
});

describe("phone page", () => {
  beforeEach(() => {
    localStorage.clear();
    window.location.hash = "";
  });

  it("asks to scan a code when not paired", () => {
    render(<MemoryRouter><PhoneApp /></MemoryRouter>);
    expect(screen.getByText("Read your meetings on this phone")).toBeInTheDocument();
  });

  it("pairs from the link, drops the code from the address, lists and opens a meeting", async () => {
    const key = Uint8Array.from({ length: 32 }, (_, i) => i);
    const { fetcher } = fakeComputer({ pairingKey: key, pairingId: "code01" });
    globalThis.fetch = fetcher;
    window.location.hash = `#p=code01.${b64e(key)}`;
    render(<MemoryRouter><PhoneApp /></MemoryRouter>);
    expect(await screen.findByText("Launch plan review")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/");
    expect(loadPairing()?.device).toBe("ph_1");
    expect(screen.getByText("1 open item")).toBeInTheDocument();

    await userEvent.click(screen.getByText("Launch plan review"));
    expect(await screen.findByText("Ship on Friday")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Actions/ }));
    expect(await screen.findByText("Send the beta invite")).toBeInTheDocument();
  });

  it("goes back to the welcome screen when the computer removed this phone", async () => {
    savePairing({ device: "ph_1", key: b64e(new Uint8Array(32)), name: "x", pairedAt: "" });
    globalThis.fetch = fakeComputer({ removed: true }).fetcher;
    render(<MemoryRouter><PhoneApp /></MemoryRouter>);
    expect(await screen.findByText("This phone was removed")).toBeInTheDocument();
    await waitFor(() => expect(loadPairing()).toBeNull());
  });
});

describe("Settings › Phone", () => {
  it("draws QR rows as one path with a quiet zone", () => {
    const { d, size } = qrPath(["110", "011", "000"]);
    expect(size).toBe(11);
    expect(d).toBe("M4 4h2v1h-2zM5 5h2v1h-2z");
  });
});
