// Core objects of the MeetMind backend contract (docs/architecture/interfaces.md). snake_case on the wire.

export type ResponsePolicy = "auto" | "suggest" | "silent";

export interface Meeting {
  id: string;
  title: string;
  url: string;
  platform: string;
  mode: "bot" | "extension";
  bot_name: string;
  status: string;
  status_detail?: string;
  response_policy?: ResponsePolicy;
  participants?: string[];
  created_at?: string;
  started_at?: string | null;
  ended_at?: string | null;
  summary?: Summary | null;
}

export interface ActionItem {
  owner?: string;
  task: string;
  due?: string;
}

export interface Summary {
  title?: string;
  overview?: string;
  key_points?: string[];
  decisions?: string[];
  action_items?: ActionItem[];
  open_questions?: string[];
  topics?: string[];
}

export interface Segment {
  id: number;
  meeting_id?: string;
  created_at?: string;
  offset_s?: number;
  duration_s?: number;
  speaker?: string;
  source?: "audio" | "chat" | "assistant";
  text: string;
  language?: string;
  translation?: string;
}

export interface Source {
  index: number;
  title?: string;
  url: string;
  domain?: string;
  snippet?: string;
  score?: number;
  engine?: string;
}

export type InteractionStatus = "answered" | "suggested" | "approved" | "dismissed";

export interface Interaction {
  id: number;
  meeting_id?: string;
  created_at?: string;
  channel?: string;
  asked_by?: string;
  question: string;
  answer: string;
  status: InteractionStatus;
  sources?: Source[];
  used_search?: boolean;
  grounded?: boolean;
  latency_ms?: number;
}

export interface Activity {
  id: string | number;
  meeting_id?: string | null;
  created_at?: string;
  agent: string;
  action: string;
  detail?: string;
  duration_ms?: number;
  status?: "ok" | "error" | "skipped";
}
