// Browser preview of the bundled pages without the app (`npm run dev`, then open
// /companion.html?demo=prompt|approval|panel|meeting|toast|idle or /onboarding.html?demo=1). Design work only.
import { demoEmit, setDemo } from "./lib/tauri";
import type { CompanionSettings, Snapshot } from "./lib/types";

const companion: CompanionSettings = {
  join_policy: "ask",
  join_mode: "auto",
  apps: { google_meet: "inherit", teams: "inherit", zoom: "inherit", webex: "inherit", slack: "inherit", other: "inherit" },
  snooze_until: null,
  ask_timeout_s: 45,
  remind_consent: true,
  calendar_ics_urls: [],
  show_companion: true,
  launch_at_login: true,
};

export function demoSnapshot(kind: string): Snapshot {
  const now = Date.now();
  const base: Snapshot = {
    status: "ready",
    status_text: "Ready",
    mascot: "idle",
    mode: "idle",
    side: "right",
    prompt: null,
    toast: null,
    meeting: null,
    answers: [],
    setup: { known: true, ready: true, active: false, percent: 100, profile: "standard" },
    paused_until: null,
    paused_indefinitely: false,
    companion,
    voice_muted: false,
    backend_up: true,
    onboarding_done: true,
    now_ms: now,
  };
  const meeting = {
    meeting_id: "m1",
    detection_id: "d1",
    app: "google_meet",
    app_label: "Google Meet",
    title: "Weekly launch sync",
    started_ms: now - 754_000,
    mode: "listen_local" as const,
    quiet: false,
    recording: true,
    connected: true,
    warning: null,
  };
  switch (kind) {
    case "prompt":
      return {
        ...base,
        status: "asking",
        status_text: "Hey, can I join in?",
        mascot: "asking",
        mode: "prompt",
        prompt: {
          detection: { id: "d1", app: "google_meet", title: "Weekly launch sync", url: null, decision: "ask", reason: null, expires_at: null, has_guests: true },
          app_label: "Google Meet",
          deadline_ms: now + 31_000,
          timeout_s: 45,
          shown_at_ms: now - 14_000,
        },
      };
    case "approval":
      return {
        ...base,
        status: "meeting",
        status_text: "In a meeting \u00b7 waiting for your OK",
        mascot: "asking",
        mode: "prompt",
        meeting: { ...meeting, mode: "participant_bot" as const, recording: false },
        approval: {
          id: "ap1",
          meeting_id: "m1",
          tool: "web_search",
          question: "What's the capacity of the Lisbon venue?",
          query: "Lisbon venue capacity",
          asker: "Priya",
          channel: "voice",
          expires_at: null,
          deadline_ms: now + 70_000,
          shown_at_ms: now - 20_000,
        },
        approvals_waiting: 0,
      };
    case "toast":
      return { ...base, status: "meeting", status_text: "In a meeting \u00b7 listening", mascot: "listening", mode: "toast", meeting, toast: { kind: "joined", text: "Lumi joined", until_ms: now + 600_000 } };
    case "panel":
    case "meeting":
      return {
        ...base,
        status: "meeting",
        status_text: "In a meeting \u00b7 listening",
        mascot: "listening",
        mode: "panel",
        meeting,
        answers: [
          {
            id: 2,
            question: "How many people fit in Riverside Hall standing?",
            answer: "Riverside Hall holds 200 standing, or 120 at tables [1]. My take: standing works if the talk stays under 20 minutes.",
            sources: [{ index: 1, url: "https://riversidehall.example/events", domain: "riversidehall.example", title: "Riverside Hall: events" }],
          },
          {
            id: 1,
            question: "How long does the printer need for the catalog?",
            answer: "Pressworks prints catalogs of up to 48 pages in 8 working days after the final proof, plus 2 days to deliver [1].",
            sources: [{ index: 1, url: "https://pressworks.example/catalogs", domain: "pressworks.example", title: "Pressworks: catalogs" }],
          },
        ],
      };
    case "idle-panel":
      return { ...base, mode: "panel" };
    default:
      return base;
  }
}

export function installDemo() {
  const kind = new URLSearchParams(location.search).get("demo") ?? "idle";
  let snap = demoSnapshot(kind);
  setDemo((cmd) => {
    if (cmd === "companion_state") return snap;
    if (cmd === "companion_set_mode") return null;
    return null;
  });
  window.setTimeout(() => {
    snap = { ...snap, now_ms: Date.now() };
    demoEmit("lumi://companion", snap);
  }, 50);
}
