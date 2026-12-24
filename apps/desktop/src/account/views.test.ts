import { beforeEach, describe, expect, it } from "vitest";
import type { Account, AuthView } from "../lib/account";
import { setDemo } from "../lib/tauri";
import { acct, calendarView, canLeaveWelcome, onAccountClick, welcomeView } from "./onboarding";
import { acctSettings, accountSection, onAccountSettingsClick } from "./settings";

const google: Account = {
  id: "google:1", provider: "google", sub: "1", email: "priya@acme.com", name: "Priya Shah", picture: "",
  calendar: "not_asked", added_at: "", needs_sign_in: false,
};
const claude: Account = { ...google, id: "claude:9", provider: "claude", sub: "9", email: "sam@example.com", name: "Sam", calendar: "none" };

const view = (over: Partial<AuthView> = {}): AuthView => ({
  providers: [
    { id: "google", name: "Google", calendar: true },
    { id: "microsoft", name: "Microsoft", calendar: true },
    { id: "claude", name: "Claude", calendar: false },
  ],
  dev: false, can_skip: false, accounts: [], active: null, without_account: false, signing_in: false, keychain_warning: null,
  ...over,
});

const text = (html: string) =>
  html.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const TECH = /token|oauth|server|\bapi\b|\burl\b|localhost|backend|keychain|scope|redirect|callback/i;

/** A stand-in for the button the click came from (no DOM in these tests). */
function btn(data: Record<string, string>): HTMLElement {
  const el = { dataset: data, closest: () => el } as unknown as HTMLElement;
  return el;
}

function host() {
  const steps: string[] = [];
  return { steps, render: () => {}, go: (s: string) => steps.push(s) };
}

beforeEach(() => {
  acct.view = view();
  acct.waiting = null;
  acct.error = "";
  acct.showProviders = false;
});

describe("welcome screen", () => {
  it("offers the three ways to sign in, in plain words", () => {
    const html = welcomeView("<svg></svg>", () => "legacy");
    expect(html.match(/data-acct="signin"/g)).toHaveLength(3);
    const t = text(html);
    expect(t).toContain("Continue with Google");
    expect(t).toContain("Continue with Microsoft");
    expect(t).toContain("Continue with Claude");
    expect(t).not.toContain("Continue without an account");
    expect(t).not.toMatch(TECH);
    expect(canLeaveWelcome()).toBe(false);
  });

  it("hides providers that aren't set up and offers skipping in development copies", () => {
    acct.view = view({ providers: [{ id: "microsoft", name: "Microsoft", calendar: true }], can_skip: true, dev: true });
    const t = text(welcomeView("", () => ""));
    expect(t).toContain("Continue with Microsoft");
    expect(t).not.toContain("Google");
    expect(t).toContain("Continue without an account");
  });

  it("waits for the browser, then shows who is signed in", () => {
    acct.waiting = "google";
    expect(text(welcomeView("", () => ""))).toContain("Finish signing in in your browser");
    acct.waiting = null;
    acct.view = view({ accounts: [google], active: google.id });
    const t = text(welcomeView("", () => ""));
    expect(t).toContain("Priya Shah");
    expect(t).toContain("Get started");
    expect(canLeaveWelcome()).toBe(true);
  });

  it("falls back to the old welcome outside the app", () => {
    acct.view = null;
    expect(welcomeView("", () => "legacy")).toBe("legacy");
  });
});

describe("calendar step", () => {
  it("says what Lumi reads and can be skipped", () => {
    acct.view = view({ accounts: [google], active: google.id });
    const t = text(calendarView());
    expect(t).toContain("Let Lumi see your upcoming meetings");
    expect(t).toContain("Skip");
    expect(t).toContain("Allow");
    expect(t).toContain("never adds, changes or deletes");
    expect(t).not.toMatch(TECH);
  });
});

describe("onboarding actions", () => {
  it("goes to the calendar step after a Google sign-in, past it for Claude", async () => {
    let signedIn: Account = google;
    setDemo((cmd) => {
      if (cmd === "auth_sign_in") return signedIn;
      if (cmd === "auth_state") return view({ accounts: [signedIn], active: signedIn.id });
      return null;
    });
    let h = host();
    await onAccountClick(btn({ acct: "signin", provider: "google" }), h);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.steps).toEqual(["calendar"]);
    signedIn = claude;
    h = host();
    await onAccountClick(btn({ acct: "signin", provider: "claude" }), h);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.steps).toEqual(["privacy"]);
  });

  it("shows a friendly error and nothing for a cancel", async () => {
    let fail = "timeout: no answer from the browser";
    setDemo((cmd) => {
      if (cmd === "auth_sign_in") throw new Error(fail);
      return view();
    });
    const h = host();
    await onAccountClick(btn({ acct: "signin", provider: "microsoft" }), h);
    await new Promise((r) => setTimeout(r, 0));
    expect(acct.error).toContain("took too long");
    expect(acct.waiting).toBeNull();
    fail = "cancelled: sign-in cancelled";
    await onAccountClick(btn({ acct: "signin", provider: "microsoft" }), h);
    await new Promise((r) => setTimeout(r, 0));
    expect(acct.error).toBe("");
    expect(h.steps).toEqual([]);
  });

  it("skips the calendar", async () => {
    const calls: string[] = [];
    setDemo((cmd) => {
      calls.push(cmd);
      return cmd === "auth_state" ? view({ accounts: [{ ...google, calendar: "skipped" }], active: google.id }) : null;
    });
    const h = host();
    await onAccountClick(btn({ acct: "calendar-skip" }), h);
    expect(calls).toContain("auth_calendar_skip");
    expect(h.steps).toEqual(["privacy"]);
  });
});

describe("Settings > Account", () => {
  beforeEach(() => {
    acctSettings.view = view({ accounts: [{ ...google, calendar: "granted" }, claude], active: google.id });
    acctSettings.engine = null;
    acctSettings.confirmDelete = false;
    acctSettings.error = "";
    acctSettings.message = "";
  });

  it("shows who is signed in, the calendar and the other accounts", () => {
    const t = text(accountSection());
    expect(t).toContain("Priya Shah");
    expect(t).toContain("Signed in with Google");
    expect(t).toContain("Lumi sees your upcoming meetings");
    expect(t).toContain("Use this account");
    expect(t).toContain("Sign out");
    expect(t).toContain("Delete all my data");
    expect(t).not.toMatch(TECH);
  });

  it("asks before deleting everything, with the downloads as an option", async () => {
    const calls: [string, unknown][] = [];
    setDemo((cmd, args) => {
      calls.push([cmd, args]);
      return cmd === "auth_state" ? view() : null;
    });
    await onAccountSettingsClick(btn({ acctSet: "open-delete" }), () => {});
    const t = text(accountSection());
    expect(t).toContain("Delete all your data?");
    expect(t).toContain("can't be undone");
    expect(t).toContain("Also delete what Lumi downloaded");
    acctSettings.deleteModels = true;
    await onAccountSettingsClick(btn({ acctSet: "delete-all" }), () => {});
    expect(calls.find(([c]) => c === "auth_delete_all_data")?.[1]).toEqual({ models: true });
    expect(acctSettings.confirmDelete).toBe(false);
    expect(acctSettings.message).toBe("Everything is deleted.");
  });

  it("switches and signs out", async () => {
    const calls: [string, unknown][] = [];
    setDemo((cmd, args) => {
      calls.push([cmd, args]);
      return cmd === "auth_state" ? acctSettings.view : null;
    });
    await onAccountSettingsClick(btn({ acctSet: "switch", account: "claude:9" }), () => {});
    await onAccountSettingsClick(btn({ acctSet: "sign-out", account: "google:1" }), () => {});
    expect(calls.filter(([c]) => c.startsWith("auth_") && c !== "auth_state")).toEqual([
      ["auth_switch", { account: "claude:9" }],
      ["auth_sign_out", { account: "google:1" }],
    ]);
  });
});
