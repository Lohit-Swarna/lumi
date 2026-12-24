import { describe, expect, it } from "vitest";
import { approvalChoices, approvalText, toolKind } from "./approval";
import {
  meetingLine,
  normalizeTeamAddress,
  rejoinOffer,
  showOrbLeave,
  teamServerProblem,
  teamServerSummary,
  toastButtons,
  updateLine,
} from "./notices";
import type { ActiveMeeting, Toast } from "./types";

const meeting: ActiveMeeting = {
  meeting_id: "m1",
  detection_id: "d1",
  app: "google_meet",
  app_label: "Google Meet",
  title: "Weekly sync",
  started_ms: 0,
  mode: "participant_bot",
  quiet: false,
  recording: false,
  connected: true,
  warning: null,
};

const JARGON = /\b(backend|server|localhost|token|api|url|websocket|selector)\b/i;

describe("tool approvals have kinds (v4)", () => {
  it("words the bubble per kind", () => {
    expect(approvalText({ asker: "Priya", question: "the venue's capacity", query: "", tool: "web_search" }).ask).toBe("Can I search the web for this?");
    const doc = approvalText({ asker: "Sam", question: "draft an agenda for Friday", query: "", tool: "create_doc" });
    expect(doc.ask).toBe("Can I start a doc for this?");
    expect(doc.chip).toBe("New doc");
    expect(doc.full).toBe("Sam asked: \u201cdraft an agenda for Friday\u201d. Can I start a doc for this?");
    expect(approvalText({ asker: "", question: "", query: "", tool: "create_board" }).full).toBe("Someone asked for this. Can I put this on a whiteboard?");
    expect(approvalText({ asker: "Ana", question: "recap", query: "", tool: "share_recap" }).ask).toBe("Can I post a recap in the call?");
    // unknown or missing kinds fall back to web search (v3 approvals)
    expect(toolKind("teleport")).toBe("web_search");
    expect(toolKind(undefined)).toBe("web_search");
  });

  it("keeps the four answers, with hints for the kind", () => {
    const c = approvalChoices("share_recap");
    expect(c.map((x) => x.decision)).toEqual(["once", "meeting", "always", "deny"]);
    expect(c.map((x) => x.label)).toEqual(["Allow once", "This meeting", "Always", "Don't"]);
    expect(c[3].hint).toBe("Don't post it");
    expect(approvalChoices("web_search")[3].hint).toBe("Answer without the web");
    for (const k of ["web_search", "create_doc", "create_board", "share_recap"]) {
      for (const x of approvalChoices(k)) expect(x.hint).not.toMatch(JARGON);
    }
  });
});

describe("orb controls (v4)", () => {
  it("shows toast buttons for actions and Leave after joining", () => {
    const t = (kind: string, action?: Toast["action"]): Toast => ({ kind, text: "x", until_ms: 1, action });
    expect(toastButtons(t("stopped", "rejoin"), false)).toEqual([{ act: "rejoin", label: "Rejoin", primary: true }]);
    expect(toastButtons(t("warning", "screen_permission"), true).map((b) => b.label)).toEqual(["Allow"]);
    expect(toastButtons(t("update", "restart_update"), false)[0].act).toBe("restart-update");
    expect(toastButtons(t("joined"), true)).toEqual([{ act: "leave", label: "Leave", primary: false }]);
    expect(toastButtons(t("joined"), false)).toEqual([]);
    expect(toastButtons(null, true)).toEqual([]);
  });

  it("describes the call in one line", () => {
    expect(meetingLine(meeting)).toBe("joined as a participant");
    expect(meetingLine({ ...meeting, mode: "listen_local", quiet: true })).toBe("listening on this computer \u00b7 notes only");
    expect(meetingLine({ ...meeting, note: "The host muted Lumi" })).toBe("joined as a participant \u00b7 The host muted Lumi");
  });

  it("offers Rejoin only out of a meeting, and a Leave button on the idle orb", () => {
    expect(rejoinOffer({ meeting: null, rejoin: { ...meeting, note: "stopped listening" } })).toEqual({
      title: "I stopped listening",
      text: "Weekly sync. Want me back?",
    });
    expect(rejoinOffer({ meeting: null, rejoin: meeting })?.title).toBe("I left the meeting");
    expect(rejoinOffer({ meeting, rejoin: meeting })).toBeNull();
    expect(rejoinOffer({ meeting: null, rejoin: null })).toBeNull();
    expect(showOrbLeave({ meeting, mode: "idle" })).toBe(true);
    expect(showOrbLeave({ meeting, mode: "panel" })).toBe(false);
    expect(showOrbLeave({ meeting: null, mode: "idle" })).toBe(false);
  });
});

describe("team server (v4, Settings > Advanced)", () => {
  it("normalises the address like the app", () => {
    expect(normalizeTeamAddress(" lumi.acme.com/ ")).toBe("https://lumi.acme.com");
    expect(normalizeTeamAddress("http://10.0.0.5:8000")).toBe("http://10.0.0.5:8000");
    expect(normalizeTeamAddress("")).toBe("");
  });

  it("explains problems without jargon", () => {
    expect(teamServerProblem({ url: "lumi.acme.com", token: "abc" })).toBeNull();
    for (const bad of [{ url: "", token: "" }, { url: "ftp://x", token: "" }, { url: "https://x?y=1", token: "" }, { url: "lumi.acme.com", token: "a b" }]) {
      const p = teamServerProblem(bad);
      expect(p).toBeTruthy();
      expect(p).not.toMatch(JARGON);
    }
    expect(teamServerSummary(null)).toBe("Lumi runs on this computer.");
    expect(teamServerSummary({ url: "lumi.acme.com", token: "x" })).toBe("Lumi uses your team's setup at lumi.acme.com. Meetings are handled there.");
  });
});

describe("updates (v4)", () => {
  it("says what happens with updates", () => {
    expect(updateLine({ enabled: true, ready_version: "1.2.0", current_version: "1.1.0", auto_update: true })).toBe("Lumi 1.2.0 is ready. Restart to update.");
    expect(updateLine({ enabled: false, ready_version: null, current_version: "1.1.0", auto_update: true })).toBe("Version 1.1.0. This copy doesn't update itself.");
    expect(updateLine({ enabled: true, ready_version: null, current_version: "1.1.0", auto_update: false })).toContain("off");
    expect(updateLine(null)).toBe("");
  });
});
