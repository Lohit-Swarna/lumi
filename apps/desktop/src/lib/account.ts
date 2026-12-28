// Accounts and sign-in (v4): pure logic for the welcome screen, the calendar step and
// Settings > Account. Unit-tested in account.test.ts. Words shown to people stay plain: no
// "token", "OAuth", "server" or "API".

export type ProviderId = "google" | "github" | "microsoft" | "claude";
export type CalendarAccess = "not_asked" | "granted" | "skipped" | "none";

export interface ProviderView {
  id: ProviderId;
  name: string;
  calendar: boolean;
}

export interface Account {
  id: string;
  provider: ProviderId;
  sub: string;
  email: string;
  name: string;
  picture: string;
  calendar: CalendarAccess;
  added_at: string;
  needs_sign_in: boolean;
}

/** What the app knows (the `auth_state` command and the `lumi://account` event). */
export interface AuthView {
  providers: ProviderView[];
  dev: boolean;
  can_skip: boolean;
  accounts: Account[];
  active: string | null;
  without_account: boolean;
  signing_in: boolean;
  keychain_warning: string | null;
}

/** `GET /api/account` from the engine. */
export interface EngineAccount {
  account: { provider: ProviderId; sub: string; email: string; name: string; picture: string } | null;
  calendar: { connected: boolean; provider: ProviderId | null; last_sync: string | null; error: string | null };
}

export const PROVIDER_NAMES: Record<ProviderId, string> = { google: "Google", github: "GitHub", microsoft: "Microsoft", claude: "Claude" };

export function providerName(p: ProviderId | string | null | undefined): string {
  return PROVIDER_NAMES[p as ProviderId] ?? "your account";
}

export function continueLabel(p: ProviderId): string {
  return `Continue with ${providerName(p)}`;
}

/** Simple monochrome marks (not the companies' logos): a letter in a ring. */
export function providerGlyph(p: ProviderId): string {
  const letter = ({ google: "G", github: "GH", microsoft: "M", claude: "C" } as Record<string, string>)[p] ?? "?";
  const size = letter.length > 1 ? 8.5 : 11.5;
  const y = letter.length > 1 ? 15.1 : 16.2;
  return `<svg class="pglyph" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="1.6"/><text x="12" y="${y}" text-anchor="middle" font-size="${size}" font-weight="700" font-family="system-ui, sans-serif" fill="currentColor">${letter}</text></svg>`;
}

export type ErrorCode =
  | "cancelled"
  | "denied"
  | "timeout"
  | "network"
  | "invalid"
  | "expired"
  | "keychain"
  | "unavailable"
  | "busy"
  | "engine"
  | "unknown";

const CODES: ErrorCode[] = ["cancelled", "denied", "timeout", "network", "invalid", "expired", "keychain", "unavailable", "busy", "engine"];

/** The app's errors read `"<code>: <detail>"`. */
export function errorCode(e: unknown): ErrorCode {
  const s = String((e as { message?: string })?.message ?? e ?? "").replace(/^Error:\s*/, "");
  const code = s.split(":")[0].trim() as ErrorCode;
  return CODES.includes(code) ? code : "unknown";
}

/** Words for a failed sign-in. Empty for "cancelled" (the person chose it). */
export function friendlyError(e: unknown, provider?: ProviderId | null): string {
  const who = provider ? providerName(provider) : "the sign-in page";
  switch (errorCode(e)) {
    case "cancelled":
      return "";
    case "denied":
      return "You didn't give permission, so nothing changed. You can try again any time.";
    case "timeout":
      return "Signing in took too long, so Lumi stopped waiting. Try again when you're ready.";
    case "network":
      return `Lumi couldn't reach ${who}. Check your internet connection and try again.`;
    case "expired":
      return "Please sign in again.";
    case "keychain":
      return "Lumi couldn't save your sign-in in this computer's password storage. You can keep going, but you may need to sign in again next time.";
    case "unavailable":
      return provider ? `Signing in with ${providerName(provider)} isn't available in this version of Lumi.` : "This isn't available in this version of Lumi.";
    case "busy":
      return "Another sign-in is still open in your browser. Finish or close it, then try again.";
    case "engine":
      return "Lumi is still starting. Wait a moment and try again.";
    case "invalid":
    case "unknown":
    default:
      return "Something went wrong while signing you in. Please try again.";
  }
}

export function activeAccount(v: AuthView | null | undefined): Account | null {
  if (!v || !v.active) return null;
  return v.accounts.find((a) => a.id === v.active) ?? null;
}

export function otherAccounts(v: AuthView | null | undefined): Account[] {
  if (!v) return [];
  return v.accounts.filter((a) => a.id !== v.active);
}

export function displayName(a: Pick<Account, "name" | "email" | "provider">): string {
  return a.name.trim() || a.email.trim() || `${providerName(a.provider)} account`;
}

export function initials(a: Pick<Account, "name" | "email" | "provider">): string {
  const parts = displayName(a).replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  const s = (parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "");
  return (s || "?").toUpperCase();
}

export function signedInWith(a: Pick<Account, "provider">): string {
  return `Signed in with ${providerName(a.provider)}`;
}

/** Google and Microsoft share calendars; GitHub and Claude have none. */
export function hasCalendar(p: ProviderId): boolean {
  return p === "google" || p === "microsoft";
}

/** After signing in: the calendar step for Google / Microsoft when it wasn't answered yet. */
export function nextStepAfterSignIn(a: Account): "calendar" | "privacy" {
  return hasCalendar(a.provider) && a.calendar === "not_asked" ? "calendar" : "privacy";
}

/** Onboarding may go on past the welcome screen. */
export function welcomeDone(v: AuthView | null | undefined): boolean {
  if (!v) return false;
  if (activeAccount(v)) return true;
  if (v.without_account && v.can_skip) return true;
  // a copy of Lumi without any way to sign in must not lock people out
  return v.providers.length === 0 && v.can_skip;
}

export const CALENDAR_READS: string[] = [
  "The titles and times of your meetings",
  "Their call links (Google Meet, Microsoft Teams, Zoom)",
  "Who's invited, so Lumi can tell your team from outside guests",
];

export const CALENDAR_PROMISES: string[] = [
  "Lumi only reads. It never adds, changes or deletes anything in your calendar.",
  "What it reads stays on this computer.",
];

export function calendarLine(a: Account, engine?: EngineAccount | null): { text: string; warn: boolean } {
  if (!hasCalendar(a.provider)) return { text: `${providerName(a.provider)} accounts don't have a calendar.`, warn: false };
  if (a.needs_sign_in) return { text: "Sign in again so Lumi can see your upcoming meetings.", warn: true };
  if (a.calendar !== "granted") return { text: "Lumi doesn't see your calendar.", warn: false };
  const cal = engine?.calendar;
  if (cal?.error) return { text: cal.error, warn: true };
  return { text: `Lumi sees your upcoming meetings in your ${providerName(a.provider)} calendar.`, warn: false };
}

export const DELETE_ALL = {
  title: "Delete all your data?",
  body: "This deletes every meeting, transcript, note, action item, doc and whiteboard, everything Lumi remembers, and your settings. You'll be signed out. This can't be undone.",
  models: "Also delete what Lumi downloaded (you'll need to download it again)",
  confirm: "Delete everything",
  done: "Everything is deleted.",
};
