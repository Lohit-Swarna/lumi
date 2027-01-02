import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CrashReportBanner } from "../components/support/CrashReportBanner";
import type { CrashList, CrashReport } from "../lib/support";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const report: CrashReport = {
  id: "20270102T090000Z-engine-abc123", created_at: "2027-01-02T09:00:00Z", last_seen_at: "2027-01-02T09:00:00Z", count: 1,
  state: "new", source: "engine", kind: "exception", app_version: "1.0.0", engine_version: "2.0.0", os: "Windows",
  os_version: "11", arch: "AMD64", error_type: "ValueError", message: "", where: "app/x.py:1 in f", stack: ["app/x.py:1 in f"],
  during: "", summary: "Lumi's engine ran into an error it didn't expect (ValueError)",
};

/** A tiny stand-in for the engine's /api/support and /api/settings. */
function fakeServer(initial: CrashList) {
  let list = structuredClone(initial);
  const calls: { method: string; path: string; body?: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, body });
    if (method === "GET" && path === "/api/support/crash-reports") return jsonResponse(list);
    if (method === "PUT" && path === "/api/settings") {
      const pref = body.privacy.crash_reports;
      list = pref === "off" ? { preference: "off", ask: false, offer: false, reports: [] } : { ...list, preference: pref, ask: false, offer: pref === "on" };
      return jsonResponse({});
    }
    if (method === "GET" && path.startsWith("/api/support/crash-reports/")) {
      return jsonResponse({ report, text: "**Lumi's engine ran into an error it didn't expect (ValueError).**\n\nNo meeting content is in this report.", issue_url: "https://github.com/Lohit-Swarna/lumi/issues/new?template=crash_report.yml", issue_has_everything: true });
    }
    if (method === "POST" && path.endsWith("/state")) {
      list = { ...list, offer: false, reports: list.reports.map((r) => ({ ...r, state: body.state })) };
      return jsonResponse({ ...report, state: body.state });
    }
    return jsonResponse({ detail: "not found" }, 404);
  }));
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("crash report banner", () => {
  it("shows nothing when there is no crash", async () => {
    const calls = fakeServer({ preference: "not_asked", ask: false, offer: false, reports: [] });
    render(<CrashReportBanner />);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(screen.queryByRole("region", { name: "Crash report" })).toBeNull();
  });

  it("asks once; yes shows the whole report and GitHub is only opened by the person", async () => {
    const calls = fakeServer({ preference: "not_asked", ask: true, offer: false, reports: [report] });
    const open = vi.fn();
    vi.stubGlobal("open", open);
    render(<CrashReportBanner />);
    expect(await screen.findByText("Lumi closed unexpectedly. Want to help fix it?")).toBeTruthy();
    expect(screen.getByText(/Never anything from your meetings/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Yes, show me" }));
    expect(await screen.findByLabelText("Report text")).toBeTruthy();
    expect(calls.some((c) => c.method === "PUT" && (c.body as { privacy: { crash_reports: string } }).privacy.crash_reports === "on")).toBe(true);
    // nothing was sent: no request left this computer, and GitHub isn't open
    expect(calls.every((c) => c.path.startsWith("/api/"))).toBe(true);
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Report on GitHub" }));
    expect(open).toHaveBeenCalledWith("https://github.com/Lohit-Swarna/lumi/issues/new?template=crash_report.yml", "_blank", "noopener,noreferrer");
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/state") && (c.body as { state: string }).state === "sent")).toBe(true));
  });

  it("no thanks turns crash reports off", async () => {
    const calls = fakeServer({ preference: "not_asked", ask: true, offer: false, reports: [report] });
    render(<CrashReportBanner />);
    fireEvent.click(await screen.findByRole("button", { name: "No thanks" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && (c.body as { privacy: { crash_reports: string } }).privacy.crash_reports === "off")).toBe(true));
    await waitFor(() => expect(screen.queryByText("Lumi closed unexpectedly. Want to help fix it?")).toBeNull());
  });

  it("after a yes, offers new reports and 'not now' keeps them for later", async () => {
    const calls = fakeServer({ preference: "on", ask: false, offer: true, reports: [report] });
    render(<CrashReportBanner />);
    expect(await screen.findByText("Lumi saved a crash report")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/state") && (c.body as { state: string }).state === "kept")).toBe(true));
  });
});
