/**
 * Pure reducer that applies live WebSocket events to the state of one meeting view.
 * Kept free of React so it can be unit-tested.
 */
import { isActive } from "./format";
import type { Activity, Artifact, Interaction, LiveEvent, MeetingDetail, Segment, SpeakingData, WorkItem } from "./types";
import { normalizeItems } from "./workItems";

export interface LiveMeetingState {
  detail: MeetingDetail | null;
  /** Newest first. */
  activity: Activity[];
  thinking: { question: string; stage: string; asker: string; channel: string } | null;
  speaking: (SpeakingData & { started_at: number }) | null;
  lastError: string | null;
  /** v3 docs and whiteboards, newest first; null until loaded (or when the server has none). */
  artifacts: Artifact[] | null;
}

export type LiveMeetingAction =
  | { type: "load"; detail: MeetingDetail; activity?: Activity[] }
  | { type: "event"; event: LiveEvent; now?: number }
  | { type: "speaking_done" }
  | { type: "clear_error" }
  | { type: "artifacts"; artifacts: Artifact[] }
  /** A local change (create, save, revise) that should show before the server's event arrives. */
  | { type: "artifact"; artifact: Artifact }
  | { type: "artifact_removed"; id: string }
  | { type: "action_items"; items: WorkItem[] }
  | { type: "notes"; notes: string; locked?: boolean };

export const ACTIVITY_CAP = 300;

export const initialLiveState: LiveMeetingState = {
  detail: null,
  activity: [],
  thinking: null,
  speaking: null,
  lastError: null,
  artifacts: null,
};

/**
 * The contract puts `notes_locked` and `action_items` on the meeting dict (and `notes` on both the detail and
 * the meeting). Lift them to the top level of the detail so views read one place.
 */
export function normalizeDetail(d: MeetingDetail): MeetingDetail {
  const m = d.meeting;
  return {
    ...d,
    notes: d.notes ?? m.notes ?? "",
    notes_locked: d.notes_locked ?? m.notes_locked ?? false,
    action_items: normalizeItems(d.action_items ?? m.action_items),
  };
}

const newestFirst = (a: Artifact, b: Artifact) => (b.created_at ?? "").localeCompare(a.created_at ?? "");

/** Insert or replace an artifact, ignoring stale copies (a lower version than the one we have). */
export function upsertArtifact(list: Artifact[] | null, a: Artifact): Artifact[] {
  const cur = list ?? [];
  const i = cur.findIndex((x) => x.id === a.id);
  if (i === -1) return [...cur, a].sort(newestFirst);
  const old = cur[i];
  if ((a.version ?? 0) < (old.version ?? 0)) return cur;
  const next = cur.slice();
  next[i] = { ...old, ...a, content: a.content ?? old.content };
  return next;
}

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
        detail: normalizeDetail(action.detail),
        activity: action.activity ? action.activity.slice(0, ACTIVITY_CAP) : state.activity,
      };
    case "artifacts":
      return { ...state, artifacts: [...action.artifacts].sort(newestFirst) };
    case "artifact":
      return { ...state, artifacts: upsertArtifact(state.artifacts, action.artifact) };
    case "artifact_removed":
      return { ...state, artifacts: (state.artifacts ?? []).filter((a) => a.id !== action.id) };
    case "action_items":
      return state.detail ? { ...state, detail: { ...state.detail, action_items: normalizeItems(action.items) } } : state;
    case "notes":
      return state.detail
        ? { ...state, detail: { ...state.detail, notes: action.notes, notes_locked: action.locked ?? state.detail.notes_locked } }
        : state;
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
    case "artifact": {
      const a = (e.data as { artifact?: Artifact })?.artifact ?? (e.data as unknown as Artifact);
      return a?.id ? { ...state, artifacts: upsertArtifact(state.artifacts, a) } : state;
    }
    default:
      break;
  }

  if (!d) return state;
  switch (e.type) {
    case "status": {
      const m = e.data;
      return {
        ...state,
        detail: {
          ...d,
          meeting: { ...d.meeting, ...m },
          live: isActive(m.status),
          ...(m.notes_locked !== undefined ? { notes_locked: m.notes_locked } : {}),
          ...(Array.isArray(m.action_items) ? { action_items: normalizeItems(m.action_items) } : {}),
        },
      };
    }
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
      return { ...state, detail: { ...d, notes: e.data.notes ?? d.notes, notes_locked: e.data.locked ?? d.notes_locked } };
    case "action_items":
      return { ...state, detail: { ...d, action_items: normalizeItems(e.data?.items) } };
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
