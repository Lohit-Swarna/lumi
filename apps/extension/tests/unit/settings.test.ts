import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, sanitizeSettings, normalizeBaseUrl, isLocalUrl, originPattern, meetingDashboardUrl } from "../../src/shared/settings";

function memoryArea() {
  const data: Record<string, unknown> = {};
  return {
    data,
    get: vi.fn(async (key: string) => (key in data ? { [key]: structuredClone(data[key]) } : {})),
    set: vi.fn(async (items: Record<string, unknown>) => Object.assign(data, structuredClone(items))),
  };
}

let local: ReturnType<typeof memoryArea>;
let sync: ReturnType<typeof memoryArea>;

beforeEach(() => {
  local = memoryArea();
  sync = memoryArea();
  (globalThis as unknown as { chrome: unknown }).chrome = { storage: { local, sync } };
});

describe("settings storage", () => {
  it("returns defaults when nothing is stored", async () => {
    expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.backendUrl).toBe("http://localhost:8000");
    expect(DEFAULT_SETTINGS.voiceReplies).toBe(false);
    expect(DEFAULT_SETTINGS.speakIntoCall).toBe(false);
    expect(DEFAULT_SETTINGS.includeMic).toBe(false);
  });

  it("merges patches and stores only in chrome.storage.local (the token is never synced)", async () => {
    await saveSettings({ apiToken: "  secret-token ", responsePolicy: "auto" });
    const s = await saveSettings({ botName: "Ada" });
    expect(s).toMatchObject({ apiToken: "secret-token", responsePolicy: "auto", botName: "Ada" });
    expect(local.set).toHaveBeenCalledTimes(2);
    expect(sync.set).not.toHaveBeenCalled();
    expect((local.data.settings as { apiToken: string }).apiToken).toBe("secret-token");
  });

  it("sanitises invalid stored values", () => {
    const s = sanitizeSettings({ backendUrl: "javascript:alert(1)", responsePolicy: "loud", theme: 3, voiceReplies: "yes", botName: "   " });
    expect(s.backendUrl).toBe(DEFAULT_SETTINGS.backendUrl);
    expect(s.responsePolicy).toBe("suggest");
    expect(s.theme).toBe("system");
    expect(s.voiceReplies).toBe(false);
    expect(s.botName).toBe("Lumi");
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });
});

describe("URL helpers", () => {
  it("normalises base URLs", () => {
    expect(normalizeBaseUrl("localhost:8000/")).toBe("http://localhost:8000");
    expect(normalizeBaseUrl(" https://mm.example.com/base/// ")).toBe("https://mm.example.com/base");
    expect(normalizeBaseUrl("ftp://x")).toBe("");
    expect(normalizeBaseUrl("")).toBe("");
  });
  it("classifies local backends and builds permission patterns", () => {
    expect(isLocalUrl("http://127.0.0.1:8000")).toBe(true);
    expect(isLocalUrl("http://localhost:8000")).toBe(true);
    expect(isLocalUrl("https://mm.example.com")).toBe(false);
    expect(originPattern("https://mm.example.com:8443/x")).toBe("https://mm.example.com/*");
  });
  it("builds dashboard links (same origin as the backend by default)", () => {
    expect(meetingDashboardUrl(DEFAULT_SETTINGS, "abc")).toBe("http://localhost:8000/meetings/abc");
    expect(meetingDashboardUrl({ ...DEFAULT_SETTINGS, dashboardUrl: "http://localhost:5173" }, "abc")).toBe("http://localhost:5173/meetings/abc");
  });
});
