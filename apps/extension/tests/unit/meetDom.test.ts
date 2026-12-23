// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { detectCall, markAllSeen, readParticipantCount, readTitle, scanChat, typeIntoChat } from "../../src/content/meetDom";

// tests/fixtures/meet-mock.html is a verbatim copy of services/api/app/meetings/mock/meet.html, the local
// page that mimics the parts of Google Meet the assistant touches. Its scripts do not run under jsdom, so
// the helpers below reproduce its behaviour (join, addMsg, Enter-to-send) on the same markup.
const html = readFileSync(resolve(__dirname, "../fixtures/meet-mock.html"), "utf8");
const MEET_URL = "https://meet.google.com/abc-defg-hij";

let msgId = 0;
function load() {
  document.documentElement.innerHTML = html.replace(/<!doctype html>/i, "");
  msgId = 0;
  const box = document.querySelector('textarea[aria-label="Send a message"]') as HTMLTextAreaElement;
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const v = box.value.trim();
      if (v) addMsg("You", v);
      box.value = "";
    }
  });
  (document.getElementById("chatbtn") as HTMLButtonElement).onclick = () => {
    (document.getElementById("chat") as HTMLElement).style.display = "flex";
  };
}
function join() {
  for (const id of ["prejoin", "waiting", "denied", "ended"]) (document.getElementById(id) as HTMLElement).style.display = "none";
  (document.getElementById("call") as HTMLElement).style.display = "flex";
}
function addMsg(sender: string, text: string) {
  const g = document.createElement("div");
  g.className = "grp";
  const n = document.createElement("div");
  n.className = "poVWob";
  n.textContent = sender;
  g.appendChild(n);
  const m = document.createElement("div");
  m.setAttribute("data-message-id", "m" + ++msgId);
  const t = document.createElement("div");
  t.setAttribute("jsname", "dTKtvb");
  t.textContent = text;
  m.appendChild(t);
  g.appendChild(m);
  document.getElementById("msgs")!.appendChild(g);
}

beforeEach(load);

describe("call detection", () => {
  it("is not in a call on the pre-join screen (Leave button hidden)", () => {
    const info = detectCall(document, MEET_URL);
    expect(info.meetingCode).toBe("abc-defg-hij");
    expect(info.inCall).toBe(false);
  });

  it("detects the call, participant count and chat state once joined", () => {
    join();
    const info = detectCall(document, MEET_URL);
    expect(info.inCall).toBe(true);
    expect(info.participantCount).toBe(3);
    expect(info.chatOpen).toBe(false);
    expect(readParticipantCount(document)).toBe(3);
  });

  it("needs a meeting code in the URL", () => {
    join();
    expect(detectCall(document, "https://meet.google.com/").inCall).toBe(false);
  });

  it("reads the title from the page title, ignoring the bare meeting code", () => {
    document.title = "Meet - Quarterly planning";
    expect(readTitle(document, "abc-defg-hij")).toBe("Quarterly planning");
    document.title = "Meet – abc-defg-hij";
    expect(readTitle(document, "abc-defg-hij")).toBe("");
    const t = document.createElement("div");
    t.setAttribute("data-meeting-title", "Design review");
    document.body.appendChild(t);
    expect(readTitle(document, "abc-defg-hij")).toBe("Design review");
  });
});

describe("chat reading", () => {
  it("returns new messages with their group sender, once", () => {
    join();
    const seen = new WeakSet<Element>();
    addMsg("Priya", "What was Q3 revenue?");
    addMsg("Sam", "Also the churn rate");
    expect(scanChat(document, seen)).toEqual([
      { id: "m1", sender: "Priya", text: "What was Q3 revenue?", self: false },
      { id: "m2", sender: "Sam", text: "Also the churn rate", self: false },
    ]);
    expect(scanChat(document, seen)).toEqual([]);
    addMsg("You", "my own message");
    expect(scanChat(document, seen)).toEqual([{ id: "m3", sender: "You", text: "my own message", self: true }]);
  });

  it("supports a data-sender-name attribute and skips history with markAllSeen", () => {
    join();
    addMsg("Alice", "message from before the session");
    const seen = new WeakSet<Element>();
    expect(markAllSeen(document, seen)).toBe(1);
    const m = document.createElement("div");
    m.setAttribute("data-message-id", "x1");
    m.setAttribute("data-sender-name", "Dana");
    m.innerHTML = '<div data-message-text="">Hello there</div>';
    document.getElementById("msgs")!.appendChild(m);
    expect(scanChat(document, seen)).toEqual([{ id: "x1", sender: "Dana", text: "Hello there", self: false }]);
  });
});

describe("chat writing", () => {
  it("opens the chat panel, types and presses Enter", async () => {
    join();
    const res = await typeIntoChat(document, "Q3 revenue was 4.2 M [1]");
    expect(res).toEqual({ ok: true });
    expect((document.getElementById("chat") as HTMLElement).style.display).toBe("flex");
    const seen = new WeakSet<Element>();
    expect(scanChat(document, seen)).toEqual([{ id: "m1", sender: "You", text: "Q3 revenue was 4.2 M [1]", self: true }]);
  });

  it("fails cleanly when there is no chat panel", async () => {
    join();
    document.getElementById("chat")!.remove();
    document.getElementById("chatbtn")!.remove();
    const res = await typeIntoChat(document, "hello", { openTimeoutMs: 200 });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/chat panel/);
  });
});
