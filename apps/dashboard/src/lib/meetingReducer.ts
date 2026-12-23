/**
 * Pure reducer that applies live WebSocket events to the state of one meeting view.
 * Kept free of React so it can be unit-tested.
 */
import { isActive } from "./format";
import type { Activity, Interaction, LiveEvent, MeetingDetail, Segment, SpeakingData } from "./types";

export interface LiveMeetingState {
  detail: MeetingDetail | null;
  /** Newest first. */
  activity: Activity[];
  thinking: { question: string; stage: string; asker: string; channel: string } | null;
  speaking: (SpeakingData & { started_at: number }) | null;
  lastError: string | null;
}

export type LiveMeetingAction =
  | { type: "load"; detail: MeetingDetail; activity?: Activity[] }
  | { type: "event"; event: LiveEvent; now?: number }
  | { type: "speaking_done" }
  | { type: "clear_error" };

export const ACTIVITY_CAP = 300;

export const initialLiveState: LiveMeetingState = {
  detail: null,
  activity: [],
  thinking: null,
  speaking: null,
  lastError: null,
};

export function upsertById<T extends { id: number | string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i === -1) return [...list, item];
  const next = list.slice();
  next[i] = { ...next[i], ...item };
  return next;
}

function upsertSegment(list: Segment[], s: Segment): Segment[] {
  const i = list.findIndex((x) => x.id === s.id);
  if (i !== -1) {
    const next = list.slice();
    next[i] = { ...next[i], ...s };
    return next;
  }
  // Keep chronological order even when events arrive slightly out of order.
  const last = list[list.length - 1];
  if (!last || last.offset_s <= s.offset_s) return [...list, s];
  const at = list.findIndex((x) => x.offset_s > s.offset_s);
  return [...list.slice(0, at), s, ...list.slice(at)];
}

function upsertActivity(list: Activity[], a: Activity): Activity[] {
  const without = list.filter((x) => x.id !== a.id);
  return [a, ...without].slice(0, ACTIVITY_CAP);
}

export function pendingSuggestions(interactions: Interaction[]): Interaction[] {
  return interactions.filter((i) => i.status === "suggested");
}

export function liveMeetingReducer(state: LiveMeetingState, action: LiveMeetingAction): LiveMeetingState {
  switch (action.type) {
    case "load":
      return {
        ...state,
        detail: action.detail,
        activity: action.activity ? action.activity.slice(0, ACTIVITY_CAP) : state.activity,
      };
    case "speaking_done":
      return { ...state, speaking: null };
    case "clear_error":
      return { ...state, lastError: null };
    case "event":
      return applyEvent(state, action.event, action.now ?? Date.now());
  }
}

function applyEvent(state: LiveMeetingState, e: LiveEvent, now: number): LiveMeetingState {
  const d = state.detail;
  if (d && e.meeting_id && e.meeting_id !== d.meeting.id) return state;

  switch (e.type) {
    case "activity":
      return { ...state, activity: upsertActivity(state.activity, e.data) };
    case "thinking":
      return { ...state, thinking: { question: e.data.question, stage: "Thinking", asker: e.data.asker, channel: e.data.channel } };
    case "progress":
      return {
        ...state,
        thinking: {
          asker: state.thinking?.asker ?? "",
          channel: state.thinking?.channel ?? "",
          question: e.data.question || state.thinking?.question || "",
          stage: e.data.stage,
        },
      };
    case "speaking":
      return { ...state, speaking: { ...e.data, started_at: now } };
    case "error":
      return { ...state, lastError: e.data.message, thinking: null };
    default:
      break;
  }

  if (!d) return state;
  switch (e.type) {
    case "status":
      return { ...state, detail: { ...d, meeting: { ...d.meeting, ...e.data }, live: isActive(e.data.status) } };
    case "segment":
    case "segment_update":
      return { ...state, detail: { ...d, segments: upsertSegment(d.segments, e.data) } };
    case "interaction":
      return { ...state, thinking: null, detail: { ...d, interactions: upsertById(d.interactions, e.data) } };
    case "suggestion":
      return {
        ...state,
        thinking: null,
        detail: { ...d, interactions: upsertById(d.interactions, { ...e.data, status: e.data.status ?? "suggested" }) },
      };
    case "notes":
      return { ...state, detail: { ...d, notes: e.data.notes } };
    case "summary":
      return { ...state, detail: { ...d, meeting: { ...d.meeting, summary: e.data } } };
    default:
      return state;
  }
}

/** Everyone heard or listed in the meeting, most active first. */
export function participantsOf(detail: MeetingDetail): { name: string; lines: number; listed: boolean }[] {
  const counts = new Map<string, number>();
  for (const s of detail.segments) {
    if (s.source === "assistant") continue;
    counts.set(s.speaker, (counts.get(s.speaker) ?? 0) + 1);
  }
  const listed = new Set(detail.meeting.participants ?? []);
  for (const p of listed) if (!counts.has(p)) counts.set(p, 0);
  return [...counts.entries()]
    .map(([name, lines]) => ({ name, lines, listed: listed.has(name) }))
    .sort((a, b) => b.lines - a.lines || a.name.localeCompare(b.name));
}
