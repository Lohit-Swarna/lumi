import { describe, expect, it } from "vitest";
import {
  activeAccount,
  calendarLine,
  continueLabel,
  displayName,
  errorCode,
  friendlyError,
  hasCalendar,
  initials,
  nextStepAfterSignIn,
  otherAccounts,
  providerGlyph,
  providerName,
  signedInWith,
  welcomeDone,
  CALENDAR_READS,
  type Account,
  type AuthView,
} from "./account";

const acct = (over: Partial<Account> = {}): Account => ({
  id: "google:1",
  provider: "google",
  sub: "1",
  email: "priya@acme.com",
  name: "Priya Shah",
  picture: "",
  calendar: "not_asked",
  added_at: "2026-12-24T10:00:00Z",
  needs_sign_in: false,
  ...over,
});

const view = (over: Partial<AuthView> = {}): AuthView => ({
  providers: [
    { id: "google", name: "Google", calendar: true },
    { id: "github", name: "GitHub", calendar: false },
    { id: "microsoft", name: "Microsoft", calendar: true },
    { id: "claude", name: "Claude", calendar: false },
  ],
  dev: false,
  can_skip: false,
  accounts: [],
  active: null,
  without_account: false,
  signing_in: false,
  keychain_warning: null,
  ...over,
});

const TECH = /token|oauth|server|api\b|url|localhost|backend|keychain|scope|http/i;

describe("sign-in errors", () => {
  it("reads the code the app sends", () => {
    expect(errorCode("timeout: no answer from the browser")).toBe("timeout");
    expect(errorCode(new Error("denied: permission was not given"))).toBe("denied");
    expect(errorCode("Error: network: not reachable")).toBe("network");
    expect(errorCode("something else")).toBe("unknown");
    expect(errorCode(undefined)).toBe("unknown");
  });

  it("speaks plainly and stays quiet when the person cancelled", () => {
    expect(friendlyError("cancelled: sign-in cancelled")).toBe("");
    for (const code of ["denied", "timeout", "network", "invalid", "expired", "keychain", "unavailable", "busy", "engine", "weird"]) {
      const msg = friendlyError(`${code}: invalid_grant from https://auth.claude.com token endpoint`, "claude");
      expect(msg.length).toBeGreaterThan(10);
      expect(msg).not.toMatch(TECH);
    }
    expect(friendlyError("network: x", "microsoft")).toContain("Microsoft");
    expect(friendlyError("unavailable: x", "claude")).toContain("Claude");
  });
});

describe("accounts", () => {
  it("finds the active one and the others", () => {
    const a = acct();
    const b = acct({ id: "microsoft:2", provider: "microsoft", sub: "2", name: "", email: "sam@outlook.com" });
    const v = view({ accounts: [a, b], active: b.id });
    expect(activeAccount(v)).toEqual(b);
    expect(otherAccounts(v)).toEqual([a]);
    expect(activeAccount(view())).toBeNull();
    expect(activeAccount(null)).toBeNull();
  });

  it("names people", () => {
    expect(displayName(acct())).toBe("Priya Shah");
    expect(displayName(acct({ name: " ", email: "sam@outlook.com" }))).toBe("sam@outlook.com");
    expect(displayName(acct({ name: "", email: "", provider: "claude" }))).toBe("Claude account");
    expect(initials(acct())).toBe("PS");
    expect(initials(acct({ name: "", email: "sam.lee@outlook.com" }))).toBe("SL");
    expect(initials(acct({ name: "Ola" }))).toBe("O");
  });

  it("labels the buttons and draws no company logos", () => {
    expect(continueLabel("google")).toBe("Continue with Google");
    expect(continueLabel("microsoft")).toBe("Continue with Microsoft");
    expect(continueLabel("claude")).toBe("Continue with Claude");
    expect(continueLabel("github")).toBe("Continue with GitHub");
    const g = providerGlyph("google");
    expect(g).toContain("currentColor");
    expect(g).not.toMatch(/#[0-9a-f]{3,6}/i);
    const gh = providerGlyph("github");
    expect(gh).toContain(">GH<");
    expect(gh).not.toMatch(/#[0-9a-f]{3,6}/i);
  });

  it("knows GitHub: no calendar, a friendly name everywhere", () => {
    expect(providerName("github")).toBe("GitHub");
    expect(hasCalendar("github")).toBe(false);
    expect(signedInWith(acct({ provider: "github" }))).toBe("Signed in with GitHub");
    expect(displayName(acct({ name: "", email: "", provider: "github" }))).toBe("GitHub account");
    expect(calendarLine(acct({ provider: "github", calendar: "none" })).text).toBe("GitHub accounts don't have a calendar.");
    expect(friendlyError("network: x", "github")).toContain("GitHub");
  });
});

describe("onboarding flow", () => {
  it("asks about the calendar only for Google and Microsoft, once", () => {
    expect(nextStepAfterSignIn(acct())).toBe("calendar");
    expect(nextStepAfterSignIn(acct({ provider: "microsoft" }))).toBe("calendar");
    expect(nextStepAfterSignIn(acct({ provider: "claude", calendar: "none" }))).toBe("privacy");
    expect(nextStepAfterSignIn(acct({ provider: "github", calendar: "none" }))).toBe("privacy");
    expect(nextStepAfterSignIn(acct({ calendar: "granted" }))).toBe("privacy");
    expect(nextStepAfterSignIn(acct({ calendar: "skipped" }))).toBe("privacy");
  });

  it("needs a sign-in to go on, except where skipping is allowed", () => {
    expect(welcomeDone(view())).toBe(false);
    expect(welcomeDone(view({ accounts: [acct()], active: "google:1" }))).toBe(true);
    // release builds ignore a stale "without account" choice
    expect(welcomeDone(view({ without_account: true }))).toBe(false);
    expect(welcomeDone(view({ without_account: true, can_skip: true, dev: true }))).toBe(true);
    // no way to sign in at all: never locked out
    expect(welcomeDone(view({ providers: [], can_skip: true }))).toBe(true);
    expect(welcomeDone(null)).toBe(false);
  });

  it("explains what the calendar step reads", () => {
    expect(CALENDAR_READS.length).toBeGreaterThanOrEqual(3);
    CALENDAR_READS.forEach((l) => expect(l).not.toMatch(TECH));
  });
});

describe("calendar line in Settings", () => {
  it("covers every state in plain words", () => {
    expect(calendarLine(acct({ provider: "claude", calendar: "none" })).text).toContain("don't have a calendar");
    expect(calendarLine(acct({ needs_sign_in: true, calendar: "granted" })).warn).toBe(true);
    expect(calendarLine(acct({ calendar: "skipped" })).text).toBe("Lumi doesn't see your calendar.");
    expect(calendarLine(acct({ calendar: "granted" })).text).toContain("Google calendar");
    const err = calendarLine(acct({ calendar: "granted" }), {
      account: null,
      calendar: { connected: false, provider: "google", last_sync: null, error: "Lumi couldn't reach your calendar." },
    });
    expect(err).toEqual({ text: "Lumi couldn't reach your calendar.", warn: true });
  });
});
