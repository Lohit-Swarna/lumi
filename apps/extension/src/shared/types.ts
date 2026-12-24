// Core objects of the Lumi backend contract (docs/architecture/interfaces.md). snake_case on the wire.

export type ResponsePolicy = "auto" | "suggest" | "silent";

export interface Meeting {
  id: string;
  title: string;
  url: string;
  platform: string;
  mode: "bot" | "extension" | "local";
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
  /** v4 adds "screen": a description of the shared screen. */
  source?: "audio" | "chat" | "assistant" | "screen";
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

// ------------------------------------------------------------------ v3: tool approvals

export type ApprovalDecision = "once" | "meeting" | "always" | "deny";

/** v4: what Lumi asks the owner's OK for (`tool` of an approval). */
export type ApprovalTool = "web_search" | "create_doc" | "create_board" | "share_recap";

/** WS `tool_approval`: Lumi wants to use a tool (web search, doc, whiteboard, recap) and waits for the owner's OK. */
export interface ToolApproval {
  id: string;
  meeting_id?: string;
  tool?: ApprovalTool | string;
  question: string;
  query?: string;
  asker?: string;
  channel?: string;
  expires_at?: string;
}

// ------------------------------------------------------------------ v2: Lumi companion (meeting detections)

export type DetectionDecision = "ask" | "join" | "quiet" | "ignore";

/**
 * POST /api/companion/detections answer (also the WS `meeting_detected` payload). `status` and `meeting_id`
 * are optional extras some servers add once someone answered; the extension never requires them.
 */
export interface Detection {
  id: string;
  app: string;
  title?: string;
  url?: string;
  decision: DetectionDecision;
  reason?: string;
  expires_at?: string;
  status?: "pending" | "joined" | "declined" | "snoozed" | "expired";
  meeting_id?: string | null;
}

export interface DetectionResult {
  detection: Detection;
  meeting?: Meeting;
  /** WS path (or URL) of the stream for a `listen_local` join; same protocol as the extension stream. */
  stream_url?: string;
}
