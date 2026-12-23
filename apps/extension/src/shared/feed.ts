// Live feed of a session (transcript, assistant answers, progress, activity, summary), reduced from
// server events. Kept by the service worker in chrome.storage.session so the side panel can be opened
// at any time and survives service worker restarts.

import type { ServerEvent } from "./protocol";
import type { Activity, Interaction, Meeting, Segment, Summary } from "./types";

export interface Pending {
  question: string;
  asker?: string;
  stage?: string;
  at: number;
}

export interface Feed {
  meetingId: string;
  meeting: Meeting | null;
  segments: Segment[];
  interactions: Interaction[];
  /** Arrival order of timeline items: "s:<segment id>" / "i:<interaction id>". */
  order: string[];
  pending: Pending[];
  activity: Activity[];
  summary: Summary | null;
  notes: string;
  speaking: { text: string; at: number } | null;
  errors: { message: string; at: number }[];
}

export const MAX_SEGMENTS = 500;
export const MAX_ACTIVITY = 30;

export function emptyFeed(meetingId = ""): Feed {
  return {
    meetingId,
    meeting: null,
    segments: [],
    interactions: [],
    order: [],
    pending: [],
    activity: [],
    summary: null,
    notes: "",
    speaking: null,
    errors: [],
  };
}

function sameQuestion(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function applyEvent(feed: Feed, ev: ServerEvent, now: number = Date.now()): Feed {
  switch (ev.type) {
    case "status":
      return { ...feed, meeting: ev.data, summary: ev.data.summary ?? feed.summary };
    case "segment":
    case "segment_update": {
      const seg = ev.data;
      const idx = feed.segments.findIndex((s) => s.id === seg.id);
      let segments: Segment[];
      let order = feed.order;
      if (idx >= 0) {
        segments = feed.segments.slice();
        segments[idx] = { ...segments[idx], ...seg };
      } else {
        segments = [...feed.segments, seg];
        order = [...order, `s:${seg.id}`];
        if (segments.length > MAX_SEGMENTS) {
          const dropped = segments.shift()!;
          order = order.filter((k) => k !== `s:${dropped.id}`);
        }
      }
      return { ...feed, segments, order };
    }
    case "thinking": {
      const pending = feed.pending.filter((p) => !sameQuestion(p.question, ev.data.question));
      pending.push({ question: ev.data.question, asker: ev.data.asker, at: now });
      return { ...feed, pending };
    }
    case "progress": {
      let found = false;
      const pending = feed.pending.map((p) => {
        if (!sameQuestion(p.question, ev.data.question)) return p;
        found = true;
        return { ...p, stage: ev.data.stage, at: now };
      });
      if (!found) pending.push({ question: ev.data.question, stage: ev.data.stage, at: now });
      return { ...feed, pending };
    }
    case "interaction":
    case "suggestion": {
      const it = ev.data;
      const idx = feed.interactions.findIndex((i) => i.id === it.id);
      let interactions: Interaction[];
      let order = feed.order;
      if (idx >= 0) {
        interactions = feed.interactions.slice();
        interactions[idx] = { ...interactions[idx], ...it };
      } else {
        interactions = [...feed.interactions, it];
        order = [...order, `i:${it.id}`];
      }
      const pending = feed.pending.filter((p) => !sameQuestion(p.question, it.question));
      return { ...feed, interactions, order, pending };
    }
    case "notes":
      return { ...feed, notes: typeof ev.data.notes === "string" ? ev.data.notes : feed.notes };
    case "summary":
      return { ...feed, summary: ev.data, pending: [] };
    case "activity": {
      const activity = [ev.data, ...feed.activity.filter((a) => a.id !== ev.data.id)].slice(0, MAX_ACTIVITY);
      return { ...feed, activity };
    }
    case "speaking":
      return { ...feed, speaking: { text: ev.data.text, at: now } };
    case "error":
      return { ...feed, errors: [...feed.errors, { message: ev.data.message, at: now }].slice(-5) };
    default:
      return feed;
  }
}

export function setInteractionStatus(feed: Feed, id: number, status: Interaction["status"]): Feed {
  return { ...feed, interactions: feed.interactions.map((i) => (i.id === id ? { ...i, status } : i)) };
}

/** Pending items older than `maxAgeMs` are treated as stale (the answer may have been lost). */
export function livePending(feed: Feed, now: number = Date.now(), maxAgeMs = 120_000): Pending[] {
  return feed.pending.filter((p) => now - p.at < maxAgeMs);
}
