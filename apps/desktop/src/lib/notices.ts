// v4 orb controls and notices: toast buttons, the meeting line, "Rejoin", team server and update
// wording. Pure, unit-tested (v4.test.ts). No technical words reach the user from here.
import type { ActiveMeeting, Snapshot, TeamServer, Toast, ToastAction } from "./types";

export interface ToastButton {
  act: "rejoin" | "screen-permission" | "restart-update" | "leave";
  label: string;
  primary: boolean;
}

const ACTION_BUTTONS: Record<ToastAction, ToastButton> = {
  rejoin: { act: "rejoin", label: "Rejoin", primary: true },
  screen_permission: { act: "screen-permission", label: "Allow", primary: true },
  restart_update: { act: "restart-update", label: "Restart", primary: true },
};

/** Buttons on a toast: its action, and Leave while Lumi has just joined. */
export function toastButtons(t: Toast | null | undefined, inMeeting: boolean): ToastButton[] {
  if (!t) return [];
  const out: ToastButton[] = [];
  if (t.action && t.action in ACTION_BUTTONS) out.push(ACTION_BUTTONS[t.action as ToastAction]);
  if (inMeeting && (t.kind === "joined" || t.kind === "quiet")) out.push({ act: "leave", label: "Leave", primary: false });
  return out;
}

/** The small line under the meeting title: how Lumi is in the call, and what's happening now. */
export function meetingLine(m: Pick<ActiveMeeting, "mode" | "quiet" | "note">): string {
  const how = m.mode === "listen_local" ? "listening on this computer" : "joined as a participant";
  return [how, m.quiet ? "notes only" : "", m.note ?? ""].filter(Boolean).join(" \u00b7 ");
}

/** Offer "Rejoin" in the panel (only while not in a meeting). */
export function rejoinOffer(s: Pick<Snapshot, "meeting" | "rejoin">): { title: string; text: string } | null {
  const r = s.rejoin;
  if (s.meeting || !r) return null;
  const stopped = r.note === "stopped listening";
  return {
    title: stopped ? "I stopped listening" : "I left the meeting",
    text: `${r.title || r.app_label}. Want me back?`,
  };
}

/** The orb's own Leave button: in a meeting, when no bubble or panel covers it. */
export function showOrbLeave(s: Pick<Snapshot, "meeting" | "mode">): boolean {
  return !!s.meeting && s.mode === "idle";
}

// ------------------------------------------------------------------------- team server (Settings)

/** What the address field accepts, normalised like the app does (https:// added, no trailing /). */
export function normalizeTeamAddress(raw: string): string {
  let u = raw.trim().replace(/\/+$/, "");
  if (!u) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = `https://${u}`;
  return u;
}

/** A friendly problem with the typed address/code, or null when it looks right. */
export function teamServerProblem(t: TeamServer): string | null {
  const url = normalizeTeamAddress(t.url);
  if (!url) return "Enter the address your IT team gave you.";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "That address doesn't look right. It usually looks like lumi.yourcompany.com.";
  }
  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname || parsed.search) {
    return "That address doesn't look right. It usually looks like lumi.yourcompany.com.";
  }
  if (/\s/.test(t.token.trim())) return "That access code doesn't look right. Copy it again without spaces.";
  return null;
}

/** Status line for Settings > Advanced. */
export function teamServerSummary(t: TeamServer | null | undefined): string {
  if (!t || !t.url.trim()) return "Lumi runs on this computer.";
  let host = t.url;
  try {
    host = new URL(normalizeTeamAddress(t.url)).host;
  } catch {
    /* keep as typed */
  }
  return `Lumi uses your team's setup at ${host}. Meetings are handled there.`;
}

// ------------------------------------------------------------------------------- updates (About)

export function updateLine(u: { enabled: boolean; ready_version: string | null; current_version: string; auto_update: boolean } | null): string {
  if (!u) return "";
  if (u.ready_version) return `Lumi ${u.ready_version} is ready. Restart to update.`;
  if (!u.enabled) return `Version ${u.current_version}. This copy doesn't update itself.`;
  return u.auto_update ? `Version ${u.current_version}. Lumi checks for updates every day.` : `Version ${u.current_version}. Automatic updates are off.`;
}
