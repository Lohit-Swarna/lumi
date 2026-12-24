// Session and Meet-tab state, persisted in chrome.storage.session by the service worker so that an MV3
// service worker restart never loses an active session.

import type { ConnState, StreamStats } from "./streamClient";

declare const __MEETMIND_TEST__: boolean;
const TEST_BUILD = typeof __MEETMIND_TEST__ !== "undefined" && __MEETMIND_TEST__;

/** A Google Meet page (test builds also accept the local Meet mock page on 127.0.0.1). */
export function isMeetPageUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.protocol === "https:" && u.hostname === "meet.google.com") return true;
    return TEST_BUILD && u.protocol === "http:" && u.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

export interface MeetState {
  tabId?: number;
  url: string;
  meetingCode: string | null;
  inCall: boolean;
  title: string;
  participants: string[];
  participantCount: number | null;
  chatOpen: boolean;
  /** MAIN-world "speak into the call" hook installed and wrapping the microphone. */
  hookActive: boolean;
  updatedAt: number;
}

export type SessionStatus = "idle" | "starting" | "live" | "stopping" | "ended" | "error";

/** Internal kinds; what people read is in the UI ("backend_down" = Lumi isn't answering). */
export type ErrorKind = "backend_down" | "auth" | "capture" | "not_found" | "meet" | "other";

export interface SessionState {
  status: SessionStatus;
  tabId: number | null;
  meetingId: string | null;
  meetingUrl: string;
  meetingCode: string | null;
  title: string;
  botName: string;
  startedAt: number | null;
  endedAt: number | null;
  conn: ConnState | "idle";
  backendDown: boolean;
  reconnectAttempt: number;
  stats: StreamStats | null;
  level: number;
  includeMic: boolean;
  micError: string;
  error: { kind: ErrorKind; message: string } | null;
  /** Dashboard link for the meeting, set once the session exists. */
  dashboardLink: string;
}

export const IDLE_SESSION: SessionState = {
  status: "idle",
  tabId: null,
  meetingId: null,
  meetingUrl: "",
  meetingCode: null,
  title: "",
  botName: "",
  startedAt: null,
  endedAt: null,
  conn: "idle",
  backendDown: false,
  reconnectAttempt: 0,
  stats: null,
  level: 0,
  includeMic: false,
  micError: "",
  error: null,
  dashboardLink: "",
};

export const SESSION_KEY = "session";
export const FEED_KEY = "feed";
export const MEET_TABS_KEY = "meetTabs";
export const CONSENT_KEY = "consented";

export function isActive(s: SessionState): boolean {
  return s.status === "starting" || s.status === "live" || s.status === "stopping";
}

const MEETING_CODE = /^\/([a-z]{3,4}-[a-z]{4}-[a-z]{3,4})(?:$|[/?#])/i;

/** Meeting code from a Meet URL path (abc-defg-hij), or null for the landing page and others. */
export function meetingCodeFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    const m = MEETING_CODE.exec(u.pathname);
    return m ? m[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Canonical meeting URL (no query/hash) for the backend. */
export function canonicalMeetUrl(url: string): string {
  try {
    const u = new URL(url);
    const code = meetingCodeFromUrl(url);
    return code ? `${u.protocol}//${u.host}/${code}` : `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return url;
  }
}
