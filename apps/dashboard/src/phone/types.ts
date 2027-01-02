/** What the phone listener answers (services/api/app/phone/views.py). */
import type { MeetingStatus, Summary } from "../lib/types";

export interface PhoneMeetingCard {
  id: string;
  title: string;
  status: MeetingStatus;
  platform: string;
  mode: string;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  participants: string[];
  overview: string;
  open_items: number;
}

export interface PhoneItem {
  text: string;
  owner: string;
  due: string;
  done: boolean;
}

export interface PhoneSegment {
  id: number;
  offset_s: number;
  speaker: string;
  source: string;
  text: string;
  translation: string;
}

export type PhoneArtifact =
  | { id: string; kind: "doc"; title: string; markdown: string }
  | { id: string; kind: "whiteboard"; title: string; notes: { text: string; group: string }[]; groups: string[] };

export interface PhoneAnswer {
  id: number;
  question: string;
  answer: string;
  asked_by: string;
  created_at: string;
}

export interface PhoneMeeting {
  meeting: PhoneMeetingCard;
  summary: Summary | null;
  notes: string;
  action_items: PhoneItem[];
  segments: PhoneSegment[];
  artifacts: PhoneArtifact[];
  answers: PhoneAnswer[];
}

export interface PhoneSearchHit {
  meeting_id: string;
  title: string;
  date: string | null;
  kind: "notes" | "action_item" | "doc" | "transcript";
  offset_s: number | null;
  snippet: string;
}

export interface PhoneSearch {
  query: string;
  results: PhoneSearchHit[];
}
