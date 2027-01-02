"""v3 "work like Claude Meetings" (interfaces.md, "# v3"): defaults, editable notes and live action items,
recaps, docs and whiteboards, tool approvals, outside guests, per-event calendar choices and asking
about past meetings."""
from __future__ import annotations

import asyncio
import functools
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.agent.action_items import apply_person_edit, from_summary, merge_extracted, similar
from app.agent.artifacts import BOARD_H, BOARD_W, artifact_kind, clean_content, layout_board, title_from_request
from app.agent.specialists import IntentAgent
from app.agent.wake import parse_chat_command
from app.companion.calendar import CalendarEvent, choice_key_end, parse_ics
from app.companion.policy import evaluate
from app.companion.service import resolve_join_mode
from app.db import Database
from app.llm.fake import FakeLLM
from app.main import create_app
from app.runtime_settings import CompanionSettings, RuntimeSettings
from app.services.approvals import ToolApprovals
from app.services.guests import guest_emails, guest_names, matches_team
from app.services.session import APPROVAL_LINE, HELP_TEXT

from .fakes import FakeBot, factory
from .test_api import MEET, poll

T0 = datetime(2026, 12, 23, 15, 0, tzinfo=timezone.utc)


@pytest.fixture
def client(services):
    FakeBot.instances.clear()
    with TestClient(create_app(services=services, bot_factory=factory())) as c:
        yield c


def start(client, **kw):
    r = client.post("/api/meetings", json={"url": MEET, **kw})
    assert r.status_code == 201, r.text
    mid = r.json()["id"]
    assert poll(lambda: client.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "in_meeting")
    return mid, FakeBot.instances[-1]


def detail(client, mid):
    return client.get(f"/api/meetings/{mid}").json()


def session_of(client, mid):
    return client.app.state.manager.sessions[mid]


def say(client, services, bot, text):
    services.stt.push(text)
    client.portal.call(bot.say_something)


def stop(client, mid):
    client.post(f"/api/meetings/{mid}/stop")
    assert poll(lambda: detail(client, mid)["meeting"]["status"] == "ended", timeout=10)


# ================================================================== 1. defaults
def test_defaults_answer_in_writing_and_join_mode_auto():
    rt = RuntimeSettings()
    assert rt.assistant.voice_replies is False
    assert rt.companion.join_mode == "auto" and rt.companion.event_choices == {}
    assert rt.tools.web_search == "ask" and rt.tools.approval_timeout_s == 90
    assert rt.guests.mode == "notes_only" and rt.guests.team_names == [] and rt.guests.team_domains == []
    assert resolve_join_mode("auto", MEET) == "participant_bot"
    assert resolve_join_mode("auto", "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0") == "participant_bot"
    assert resolve_join_mode("auto", "https://us02web.zoom.us/j/81234567890") == "participant_bot"  # v4: Zoom too
    assert resolve_join_mode("auto", "https://acme.webex.com/meet/jane") == "listen_local"
    assert resolve_join_mode("auto", "") == "listen_local"
    assert resolve_join_mode("listen_local", MEET) == "listen_local"


def test_join_notice_says_ai_transcript_notes_no_audio_and_how_to_ask():
    text = HELP_TEXT.format(name="Lumi")
    assert "Hi, I'm Lumi, an AI assistant" in text
    assert "transcript and notes of this call" in text and "no audio is saved" in text
    assert '"Lumi, ...' in text and "@Lumi" in text
    for cmd in ("/recap", "/doc", "/board"):
        assert cmd in text


def test_settings_validation_for_new_sections(client):
    for bad in ({"tools": {"web_search": "sometimes"}}, {"tools": {"approval_timeout_s": 5}},
                {"tools": {"approval_timeout_s": 601}}, {"guests": {"mode": "hide"}},
                {"guests": {"team_domains": ["not a domain"]}}, {"companion": {"join_mode": "spy"}},
                {"companion": {"event_choices": {"bad key!": "join"}}},
                {"companion": {"event_choices": {"e1": "maybe"}}}):
        assert client.put("/api/settings", json=bad).status_code == 422, bad
    r = client.put("/api/settings", json={"guests": {"team_domains": ["@Acme.com"], "team_names": ["Priya Shah"]},
                                          "tools": {"approval_timeout_s": 30}})
    assert r.status_code == 200, r.text
    assert r.json()["guests"]["team_domains"] == ["acme.com"] and r.json()["tools"]["approval_timeout_s"] == 30


def test_auto_join_mode_starts_the_participant_for_meet_and_waits_for_the_app_otherwise(client):
    client.put("/api/settings", json={"companion": {"join_policy": "auto"}})
    d = client.post("/api/companion/detections", json={"source": "desktop", "app": "google_meet", "url": MEET}).json()
    assert d["decision"] == "join" and d["status"] == "joined" and d["mode"] == "participant_bot"
    assert poll(lambda: len(FakeBot.instances) == 1)
    z = client.post("/api/companion/detections", json={"source": "desktop", "app": "webex",
                                                       "url": "https://acme.webex.com/meet/jane"}).json()
    assert z["decision"] == "join" and z["status"] == "pending"  # the desktop app listens locally
    r = client.post(f"/api/companion/detections/{z['id']}/respond", json={"action": "join", "mode": "auto"}).json()
    assert r["meeting"]["mode"] == "local" and r["stream_url"]
    for mid in (d["meeting_id"], r["meeting"]["id"]):
        client.post(f"/api/meetings/{mid}/stop")


def test_nothing_saves_audio(client, services, settings):
    mid, bot = start(client, voice_replies=True)
    say(client, services, bot, "Hey Lumi, what is the capital of France?")
    assert poll(lambda: len(detail(client, mid)["interactions"]) == 1)
    stop(client, mid)
    audio = [p for p in Path(settings.data_dir).rglob("*") if p.suffix.lower() in (".wav", ".pcm", ".mp3", ".ogg",
                                                                                    ".webm", ".flac", ".m4a")]
    assert audio == []


# ================================================================== 2. notes and action items
def test_action_item_merge_rules():
    assert similar("Send the venue shortlist", "send venue shortlist.")
    assert not similar("Send the venue shortlist", "Book flights to Lisbon")
    existing = [
        {"id": "a1", "text": "Send the venue shortlist", "owner": "", "due": "", "done": True, "source": "lumi", "edited": False},
        {"id": "a2", "text": "Book flights", "owner": "Sam", "due": "", "done": False, "source": "lumi", "edited": True},
        {"id": "a3", "text": "Ask legal about the contract", "owner": "", "due": "", "done": False, "source": "you", "edited": False},
    ]
    items, changed = merge_extracted(existing, [
        {"text": "send venue shortlist", "owner": "Priya", "due": "Friday"},  # same task: fills owner/due, keeps done
        {"text": "Book flights", "owner": "Alex", "due": "Monday"},  # edited: untouched
        {"text": "Ask legal about the contract", "owner": "Priya"},  # a person's item: untouched
        {"text": "Draft the budget", "owner": "Sam", "due": ""},  # new
        {"text": "Order the cake"},  # a person deleted this one earlier
    ], removed=["order the cake"])
    assert changed
    by_text = {i["text"]: i for i in items}
    assert by_text["Send the venue shortlist"] == {**existing[0], "owner": "Priya", "due": "Friday"}
    assert by_text["Book flights"] == existing[1] and by_text["Ask legal about the contract"] == existing[2]
    assert by_text["Draft the budget"]["source"] == "lumi" and by_text["Draft the budget"]["done"] is False
    assert "Order the cake" not in by_text and len(items) == 4
    assert merge_extracted(items, [{"text": "Draft the budget"}])[1] is False  # no duplicates

    edited, removed = apply_person_edit(items, [
        {"id": items[0]["id"], "text": "Send the venue shortlist", "owner": "Priya", "due": "Friday", "done": False},
        {"id": items[3]["id"], "text": "Draft the Q1 budget", "owner": "Sam", "due": ""},
        {"text": "Call the caterer"},
    ])
    assert edited[0]["edited"] is False and edited[0]["done"] is False  # only done changed: not an edit
    assert edited[1]["edited"] is True and edited[1]["source"] == "lumi"
    assert edited[2]["source"] == "you" and edited[2]["id"]
    assert removed == ["Book flights"]
    assert from_summary({"action_items": [{"owner": "P", "task": "Ship it", "due": "Mon"}, {"task": ""}]}) == [
        {"text": "Ship it", "owner": "P", "due": "Mon"}]


def test_notes_edit_lock_unlock_and_live_action_items(client, services):
    services.settings.summary_refresh_segments = 1000
    mid, bot = start(client)
    s = session_of(client, mid)
    for line in ("Priya: I'll send the venue shortlist by Friday.", "Sam: We need to book flights before next week."):
        sender, text = line.split(": ", 1)
        client.portal.call(bot.chat_from, sender, text)
    with client.websocket_connect(f"/api/ws?meeting={mid}") as ws:
        client.portal.call(s._refresh_notes)
        kinds = {}
        while not {"notes", "action_items"} <= set(kinds):
            ev = ws.receive_json()
            kinds[ev["type"]] = ev["data"]
    assert kinds["notes"]["locked"] is False and kinds["notes"]["notes"].startswith("Running summary")
    m = detail(client, mid)["meeting"]
    assert m["notes"] == kinds["notes"]["notes"] and m["notes_locked"] is False
    texts = {i["text"]: i for i in m["action_items"]}
    assert texts["Send the venue shortlist"]["owner"] == "Priya" and texts["Send the venue shortlist"]["due"] == "Friday"
    assert texts["Book flights"]["source"] == "lumi" and texts["Book flights"]["edited"] is False
    assert {"tool_grants", "guests", "guest_mode", "summary"} <= set(m)

    # a person edits the notes: locked, and Lumi's refresh no longer rewrites them
    r = client.put(f"/api/meetings/{mid}/notes", json={"notes": "# My notes\n- Lisbon it is"})
    assert r.status_code == 200 and r.json()["notes_locked"] is True and r.json()["notes"].startswith("# My notes")
    client.portal.call(bot.chat_from, "Alex", "Lisbon has the best weather in March.")
    client.portal.call(s._refresh_notes)
    assert detail(client, mid)["meeting"]["notes"] == "# My notes\n- Lisbon it is"

    # a person edits the action items: their changes survive the next refresh, done stays, deleted stays deleted
    items = detail(client, mid)["meeting"]["action_items"]
    shortlist = next(i for i in items if i["text"] == "Send the venue shortlist")
    flights = next(i for i in items if i["text"] == "Book flights")
    r = client.put(f"/api/meetings/{mid}/action-items", json={"items": [
        {**shortlist, "text": "Send the venue shortlist to Sam", "done": True},
        {"text": "Call the caterer", "owner": "Me"},
    ]})
    assert r.status_code == 200, r.text
    saved = r.json()["items"]
    assert saved[0]["edited"] is True and saved[0]["done"] is True and saved[0]["source"] == "lumi"
    assert saved[1]["source"] == "you" and saved[1]["edited"] is False
    client.portal.call(bot.chat_from, "Priya", "I'll send the venue shortlist by Friday.")
    client.portal.call(bot.chat_from, "Sam", "We need to book flights before next week.")
    client.portal.call(s._refresh_notes)
    after = detail(client, mid)["meeting"]["action_items"]
    assert after[0] == saved[0] and after[1] == saved[1]
    assert not any(similar(i["text"], flights["text"]) for i in after)  # deleted by a person: not added back
    assert client.put(f"/api/meetings/{mid}/action-items", json={"items": [{"text": ""}]}).status_code == 422

    # unlock: Lumi writes the notes again
    r = client.post(f"/api/meetings/{mid}/notes/unlock")
    assert r.json()["notes_locked"] is False
    client.portal.call(s._refresh_notes)
    assert detail(client, mid)["meeting"]["notes"].startswith("Running summary")
    assert client.put("/api/meetings/nope/notes", json={"notes": "x"}).status_code == 404
    stop(client, mid)


class MinutesLLM(FakeLLM):
    async def chat(self, messages, **kw):
        if "### task: summary" in messages[0]["content"]:
            self.calls.append(messages)
            return json.dumps({"title": "Sync", "overview": "We planned the offsite.", "key_points": [], "decisions": [],
                               "action_items": [{"owner": "Priya", "task": "Send the venue shortlist", "due": "Friday"},
                                                {"owner": "Alex", "task": "Reserve the bus", "due": ""}],
                               "open_questions": [], "topics": []})
        return await super().chat(messages, **kw)


def test_final_summary_action_items_are_merged(services):
    services.llm = MinutesLLM()
    FakeBot.instances.clear()
    with TestClient(create_app(services=services, bot_factory=factory())) as c:
        mid, bot = start(c)
        c.put(f"/api/meetings/{mid}/action-items", json={"items": [
            {"text": "Send the venue shortlist", "owner": "Priya", "done": True, "source": "you"}]})
        c.portal.call(bot.chat_from, "Priya", "Let's wrap up.")
        stop(c, mid)
        items = detail(c, mid)["meeting"]["action_items"]
        assert [i["text"] for i in items] == ["Send the venue shortlist", "Reserve the bus"]
        assert items[0]["done"] is True and items[0]["source"] == "you"
        assert items[1]["source"] == "lumi" and items[1]["owner"] == "Alex"
        md = c.get(f"/api/meetings/{mid}/export", params={"format": "md"}).text
        assert "## Action items" in md and "- [x] **Priya**: Send the venue shortlist" in md


# ================================================================== 3. recap
def test_recap_by_voice_chat_alias_and_dashboard(client, services):
    mid, bot = start(client)
    client.put(f"/api/meetings/{mid}/action-items", json={"items": [
        {"text": "Book flights", "owner": "Sam", "due": "Monday"}, {"text": "Old task", "done": True}]})
    client.portal.call(bot.chat_from, "Priya", "We agreed on Lisbon for the offsite.")
    say(client, services, bot, "Lumi, share a recap")
    assert poll(lambda: any(c.startswith("Recap so far") for c in bot.chat))
    recap = next(c for c in bot.chat if c.startswith("Recap so far"))
    assert "Open action items:\n- Sam: Book flights (due Monday)" in recap and "Old task" not in recap
    n = len(bot.chat)
    client.portal.call(bot.chat_from, "Alex", "/summary")  # the notes so far
    assert poll(lambda: any(c.startswith("Notes so far:") for c in bot.chat))
    client.portal.call(bot.chat_from, "Alex", "/actions")  # the open action items
    assert poll(lambda: "Open action items:\n- Sam: Book flights (due Monday)" in bot.chat)
    # /recap drafts the follow-up email for the owner's app: only a short line reaches the call, nothing is sent
    client.portal.call(bot.chat_from, "Alex", "/recap")
    assert poll(lambda: any("drafted the follow-up email" in c and "Nothing was sent" in c for c in bot.chat))
    draft = detail(client, mid)["interactions"][-1]
    assert draft["question"] == "/recap" and draft["answer"].startswith("Follow-up email draft")
    assert "Book flights" in draft["answer"] and not any(c.startswith("Follow-up email") for c in bot.chat)
    assert len(bot.chat) == n + 3

    r = client.post(f"/api/meetings/{mid}/recap", json={"post": False}).json()
    assert r["posted"] is False and r["text"].startswith("Recap so far") and len(bot.chat) == n + 3
    r = client.post(f"/api/meetings/{mid}/recap", json={"post": True}).json()
    assert r["posted"] is True and bot.chat[-1] == r["text"]
    stop(client, mid)
    r = client.post(f"/api/meetings/{mid}/recap", json={"post": True}).json()  # meeting over: nothing posted
    assert r["posted"] is False and "Book flights" in r["text"]


def test_recap_respects_suggest_and_silent(client, services):
    mid, bot = start(client, response_policy="suggest")
    n = len(bot.chat)
    client.portal.call(bot.chat_from, "Priya", "/summary")
    assert poll(lambda: any(i["status"] == "suggested" for i in detail(client, mid)["interactions"]))
    assert len(bot.chat) == n
    assert client.post(f"/api/meetings/{mid}/recap", json={"post": True}).json()["posted"] is True  # the owner's button
    stop(client, mid)
    mid, bot = start(client, response_policy="silent")
    assert client.post(f"/api/meetings/{mid}/recap", json={"post": True}).json()["posted"] is False
    assert bot.chat == []
    stop(client, mid)


def test_request_kinds_and_chat_commands():
    assert IntentAgent.request_kind("share a recap") == "recap"
    assert IntentAgent.request_kind("recap") == "recap"
    assert IntentAgent.request_kind("summarize so far") == "recap"
    assert IntentAgent.request_kind("what is a recap?") is None
    assert IntentAgent.request_kind("draft a plan for the offsite") == "doc"
    assert IntentAgent.request_kind("put our options on a whiteboard") == "whiteboard"
    assert IntentAgent.request_kind("what did the board decide?") is None
    assert IntentAgent.request_kind("what is the capital of France?") is None
    assert IntentAgent("Lumi").on_utterance("Lumi, recap.").action == "answer"
    assert parse_chat_command("/doc draft the agenda", "Lumi").command == "doc"
    assert parse_chat_command("/board options", "Lumi").command == "board"
    assert parse_chat_command("/whiteboard options", "Lumi").command == "board"
    assert parse_chat_command("/recap", "Lumi").command == "recap"
    assert parse_chat_command("/notes", "Lumi").command == "summary"


# ================================================================== 4. artifacts
def test_artifact_rules_titles_and_layout():
    assert artifact_kind("draft a plan for the offsite") == "doc"
    assert artifact_kind("write the agenda for Monday") == "doc"
    assert artifact_kind("start a brainstorm board for team names") == "whiteboard"
    assert artifact_kind("put the venue ideas on sticky notes") == "whiteboard"
    assert artifact_kind("how was the plan received?") is None
    assert artifact_kind("can you open the plan from last week") is None
    assert title_from_request("doc", "draft a plan for the offsite") == "Plan for the offsite"
    assert title_from_request("doc", "write a doc about the hiring process") == "Hiring process"
    assert title_from_request("whiteboard", "put our options for the offsite on a whiteboard") == "Options for the offsite"
    assert title_from_request("whiteboard", "start a brainstorm board for team names") == "Team names"
    board = layout_board([("Options", [f"o{i}" for i in range(9)]), ("Decisions", ["d"]), ("Open questions", ["q?"])])
    assert board["groups"] == ["Options", "Decisions", "Open questions"]
    xs = {g: sorted({n["x"] for n in board["notes"] if n["group"] == g}) for g in board["groups"]}
    assert xs["Options"][-1] < xs["Decisions"][0] < xs["Open questions"][0]  # one column per group, left to right
    assert all(0 <= n["x"] <= BOARD_W and 0 <= n["y"] <= BOARD_H - 100 for n in board["notes"])
    assert len({(n["x"], n["y"]) for n in board["notes"]}) == len(board["notes"])  # no overlaps
    assert layout_board([("A", ["x"])]) == layout_board([("A", ["x"])])  # deterministic
    with pytest.raises(ValueError):
        clean_content("whiteboard", {"notes": [{"text": "x", "x": "left"}]})
    with pytest.raises(ValueError):
        clean_content("doc", {"markdown": 3})
    ok = clean_content("whiteboard", {"notes": [{"id": "n1", "text": "x", "x": 5000, "y": -3, "group": "New"}], "groups": []})
    assert ok["notes"][0]["x"] == BOARD_W and ok["notes"][0]["y"] == 0 and ok["groups"] == ["New"]


def test_doc_from_chat_and_whiteboard_from_voice(client, services):
    mid, bot = start(client)
    client.portal.call(bot.chat_from, "Priya", "Lisbon or Porto for the offsite?")
    client.portal.call(bot.chat_from, "Sam", "We decided on three days in March.")
    with client.websocket_connect(f"/api/ws?meeting={mid}") as ws:
        client.portal.call(bot.chat_from, "Priya", "/doc draft a plan for the offsite")
        ev = ws.receive_json()
        while ev["type"] != "artifact":
            ev = ws.receive_json()
        art = ev["data"]["artifact"]
        assert art["kind"] == "doc" and art["status"] == "drafting" and art["title"] == "Plan for the offsite"
        assert art["requested_by"] == "Priya" and art["version"] == 1 and art["id"].startswith("art_")
        while not (ev["type"] == "artifact" and ev["data"]["artifact"]["status"] == "ready"):
            ev = ws.receive_json()
    assert 'I started "Plan for the offsite". It\'s on this meeting\'s page in Lumi.' in bot.chat
    doc = client.get(f"/api/artifacts/{art['id']}").json()
    assert doc["status"] == "ready" and doc["version"] == 2 and doc["content"]["markdown"].startswith("# ")
    assert "Lisbon or Porto" in doc["content"]["markdown"]

    say(client, services, bot, "Lumi, put our options for the offsite on a whiteboard")
    assert poll(lambda: len(client.get(f"/api/meetings/{mid}/artifacts").json()["artifacts"]) == 2)
    board = client.get(f"/api/meetings/{mid}/artifacts").json()["artifacts"][0]  # newest first
    assert board["kind"] == "whiteboard" and board["title"] == "Options for the offsite"
    assert poll(lambda: client.get(f"/api/artifacts/{board['id']}").json()["status"] == "ready")
    board = client.get(f"/api/artifacts/{board['id']}").json()
    assert board["content"]["groups"] and all(0 <= n["x"] <= 1200 and 0 <= n["y"] <= 800 for n in board["content"]["notes"])
    assert {n["group"] for n in board["content"]["notes"]} <= set(board["content"]["groups"])
    assert 'I started "Options for the offsite". It\'s on this meeting\'s page in Lumi.' in bot.chat
    md = client.get(f"/api/meetings/{mid}/export", params={"format": "md"}).text
    assert "## Docs and whiteboards" in md and "### Plan for the offsite" in md
    stop(client, mid)


def test_artifact_api_versions_conflicts_revise_delete(client, services):
    mid, bot = start(client)
    client.portal.call(bot.chat_from, "Priya", "The agenda: budget, venue, dates.")
    r = client.post(f"/api/meetings/{mid}/artifacts", json={"kind": "doc", "request": "write the agenda", "title": "Agenda"})
    assert r.status_code == 202 and r.json()["status"] == "drafting" and r.json()["title"] == "Agenda"
    aid = r.json()["id"]
    assert poll(lambda: client.get(f"/api/artifacts/{aid}").json()["status"] == "ready")
    art = client.get(f"/api/artifacts/{aid}").json()
    assert art["title"] == "Agenda" and art["requested_by"] == "Dashboard"

    ok = client.put(f"/api/artifacts/{aid}", json={"version": art["version"], "content": {"markdown": "# Agenda\n- mine"}})
    assert ok.status_code == 200 and ok.json()["version"] == art["version"] + 1
    stale = client.put(f"/api/artifacts/{aid}", json={"version": art["version"], "title": "Old"})
    assert stale.status_code == 409
    assert stale.json()["detail"]["current"]["content"]["markdown"] == "# Agenda\n- mine"
    assert client.put(f"/api/artifacts/{aid}", json={"version": ok.json()["version"], "title": "  "}).status_code == 422

    r = client.post(f"/api/artifacts/{aid}/revise", json={"request": "add a section on travel"})
    assert r.status_code == 202 and r.json()["status"] == "drafting"
    assert poll(lambda: client.get(f"/api/artifacts/{aid}").json()["status"] == "ready")
    revised = client.get(f"/api/artifacts/{aid}").json()
    assert revised["content"]["markdown"].startswith("# Agenda\n- mine")  # what people wrote is kept
    assert "add a section on travel" in revised["content"]["markdown"]

    wb = client.post(f"/api/meetings/{mid}/artifacts", json={"kind": "whiteboard", "request": "brainstorm venues"}).json()
    assert poll(lambda: client.get(f"/api/artifacts/{wb['id']}").json()["status"] == "ready")
    wb = client.get(f"/api/artifacts/{wb['id']}").json()
    bad = client.put(f"/api/artifacts/{wb['id']}", json={"version": wb["version"], "content": {"notes": "x"}})
    assert bad.status_code == 422
    moved = {"notes": [{"id": "n1", "text": "Lisbon", "x": 40, "y": 60, "color": "yellow", "group": "Options"}],
             "groups": ["Options", "Decisions"]}
    assert client.put(f"/api/artifacts/{wb['id']}", json={"version": wb["version"], "content": moved}).status_code == 200

    assert [a["id"] for a in client.get(f"/api/meetings/{mid}/artifacts").json()["artifacts"]] == [wb["id"], aid]
    assert client.delete(f"/api/artifacts/{aid}").status_code == 204
    assert client.get(f"/api/artifacts/{aid}").status_code == 404
    assert client.delete(f"/api/artifacts/{aid}").status_code == 404
    assert client.post(f"/api/meetings/{mid}/artifacts", json={"kind": "slides", "request": "x"}).status_code == 422
    assert client.post("/api/meetings/nope/artifacts", json={"kind": "doc", "request": "x"}).status_code == 404
    stop(client, mid)
    assert client.delete(f"/api/meetings/{mid}").status_code == 200
    assert client.get(f"/api/artifacts/{wb['id']}").status_code == 404  # deleted with the meeting


def test_failed_draft_is_reported(services):
    class Broken(FakeLLM):
        async def chat(self, messages, **kw):
            if "### task: artifact_board" in messages[0]["content"]:
                return "not json and"
            return await super().chat(messages, **kw)
    services.llm = Broken()
    with TestClient(create_app(services=services, bot_factory=factory())) as c:
        mid, _bot = start(c)
        aid = c.post(f"/api/meetings/{mid}/artifacts", json={"kind": "whiteboard", "request": "board"}).json()["id"]
        assert poll(lambda: c.get(f"/api/artifacts/{aid}").json()["status"] == "failed")
        assert c.get(f"/api/artifacts/{aid}").json()["error"]
        stop(c, mid)


# ================================================================== 5. tool approvals
async def test_tool_approvals_unit_timeout_and_decisions():
    events = []
    ap = ToolApprovals("m1", lambda kind, data: events.append((kind, data)))
    a = ap.open(tool="web_search", question="q", query="q", asker="Sam", channel="voice", timeout_s=0.05)
    assert events[0][0] == "tool_approval" and set(events[0][1]) == {
        "id", "meeting_id", "tool", "question", "query", "asker", "channel", "expires_at"}
    assert await ap.wait(a) == "expired" and events[-1] == ("tool_approval_resolved", {"id": a.id, "decision": "expired"})
    assert ap.pending() == []
    b = ap.open(tool="web_search", question="q2", query="q2", asker="Sam", channel="chat", timeout_s=5)
    waiter = asyncio.create_task(ap.wait(b))
    await asyncio.sleep(0)
    ap.decide(b.id, "once")
    assert await waiter == "once"
    with pytest.raises(ValueError):
        ap.decide(b.id, "deny")
    with pytest.raises(KeyError):
        ap.decide("nope", "deny")


def _pending(client, mid):
    return client.get(f"/api/meetings/{mid}/tool-approvals").json()


def test_web_search_needs_the_owners_ok(client, services):
    client.put("/api/settings", json={"tools": {"web_search": "ask"}})
    mid, bot = start(client)
    with client.websocket_connect(f"/api/ws?meeting={mid}") as ws:
        say(client, services, bot, "Hey Lumi, what is the capital of France?")
        ev = ws.receive_json()
        while ev["type"] != "tool_approval":
            ev = ws.receive_json()
        req = ev["data"]
        assert req["tool"] == "web_search" and req["channel"] == "voice" and req["query"] and req["expires_at"]
        assert poll(lambda: APPROVAL_LINE in bot.chat)
        assert [p["id"] for p in _pending(client, mid)] == [req["id"]]
        assert poll(lambda: services.llm_slots._value == 2)  # waiting for the owner holds no model slot
        r = client.post(f"/api/meetings/{mid}/tool-approvals/{req['id']}", json={"decision": "once"})
        assert r.status_code == 200 and r.json()["approval"]["status"] == "once"
        while not (ev["type"] == "tool_approval_resolved" and ev["data"] == {"id": req["id"], "decision": "once"}):
            ev = ws.receive_json()
    assert poll(lambda: len(detail(client, mid)["interactions"]) == 1)
    assert detail(client, mid)["interactions"][0]["used_search"] is True
    assert client.post(f"/api/meetings/{mid}/tool-approvals/{req['id']}", json={"decision": "deny"}).status_code == 409
    assert client.post(f"/api/meetings/{mid}/tool-approvals/nope", json={"decision": "deny"}).status_code == 404
    assert client.post(f"/api/meetings/{mid}/tool-approvals/{req['id']}", json={"decision": "maybe"}).status_code == 422

    # "once" covered one question: the next one asks again; "deny" answers without the web and says so
    say(client, services, bot, "Hey Lumi, who is the mayor of Paris?")
    assert poll(lambda: len(_pending(client, mid)) == 1)
    client.post(f"/api/meetings/{mid}/tool-approvals/{_pending(client, mid)[0]['id']}", json={"decision": "deny"})
    assert poll(lambda: len(detail(client, mid)["interactions"]) == 2)
    it = detail(client, mid)["interactions"][1]
    assert it["used_search"] is False and it["answer"].startswith("I didn't search the web for this.")

    # "meeting" covers the rest of this meeting
    say(client, services, bot, "Hey Lumi, what is the population of France today?")
    assert poll(lambda: len(_pending(client, mid)) == 1)
    client.post(f"/api/meetings/{mid}/tool-approvals/{_pending(client, mid)[0]['id']}", json={"decision": "meeting"})
    assert poll(lambda: len(detail(client, mid)["interactions"]) == 3)
    assert detail(client, mid)["meeting"]["tool_grants"] == {"web_search": "meeting"}
    say(client, services, bot, "Hey Lumi, what is the weather in Lisbon today?")
    assert poll(lambda: len(detail(client, mid)["interactions"]) == 4)
    assert detail(client, mid)["interactions"][3]["used_search"] is True and _pending(client, mid) == []

    # the owner's own questions (dashboard) never wait for a prompt
    a = client.post(f"/api/meetings/{mid}/ask", json={"question": "Who founded Linux?"}).json()
    assert a["answer"]
    stop(client, mid)
    assert client.get(f"/api/meetings/{mid}/tool-approvals").json() == []


def test_always_never_timeout_and_owner_channels(client, services):
    client.put("/api/settings", json={"tools": {"web_search": "ask"}})
    mid, bot = start(client, voice_replies=False)
    client.portal.call(bot.chat_from, "Sam", "/web SearXNG json api")
    assert poll(lambda: len(_pending(client, mid)) == 1)
    client.post(f"/api/meetings/{mid}/tool-approvals/{_pending(client, mid)[0]['id']}", json={"decision": "always"})
    assert poll(lambda: len(detail(client, mid)["interactions"]) == 1)
    assert client.get("/api/settings").json()["tools"]["web_search"] == "allow"

    client.put("/api/settings", json={"tools": {"web_search": "never"}})
    client.portal.call(bot.chat_from, "Sam", "@Lumi what is the latest news about Lisbon?")
    assert poll(lambda: len(detail(client, mid)["interactions"]) == 2)
    assert detail(client, mid)["interactions"][1]["used_search"] is False and _pending(client, mid) == []

    assert detail(client, mid)["meeting"]["tool_grants"] == {"web_search": "always"}
    stop(client, mid)

    # nobody answers: after the timeout Lumi answers without the web and says it didn't search
    client.put("/api/settings", json={"tools": {"web_search": "ask"}})
    services.runtime.current().tools.approval_timeout_s = 0.3  # (the API minimum is 10 s)
    mid, bot = start(client, voice_replies=False)
    client.portal.call(bot.chat_from, "Priya", "@Lumi what is the population of Lisbon?")
    assert poll(lambda: len(detail(client, mid)["interactions"]) == 1, timeout=10)
    it = detail(client, mid)["interactions"][0]
    assert it["answer"].startswith("I didn't search the web") and it["used_search"] is False
    stop(client, mid)

    # the playground is the owner's own: no prompt
    r = client.post("/api/assistant/ask", json={"question": "What is the capital of France?"}).json()
    assert r["used_search"] is True


# ================================================================== 6. guests
def test_guest_matching():
    team = ["Priya Shah", "Sam Lee"]
    assert matches_team("priya shah", team) and matches_team("Priya R. Shah (Host)", team)
    assert matches_team("SAM LEE", team) and not matches_team("Sam", team) and not matches_team("Alex Kim", team)
    assert guest_names(["Priya Shah", "Alex Kim (Acme)", "Lumi (AI)", "You"], team, "Lumi") == ["Alex Kim (Acme)"]
    assert guest_names(["Alex Kim"], [], "Lumi") == []  # no team list: nobody is a guest
    assert guest_emails(["priya@acme.com", "x@partner.io", "y@eu.acme.com"], ["acme.com"]) == ["x@partner.io"]
    assert guest_emails(["x@partner.io"], []) == []


def test_notes_only_holds_answers_back_but_keeps_the_notice(client, services):
    client.put("/api/settings", json={"guests": {"team_names": ["Priya Shah", "Sam Lee"]}})
    mid, bot = start(client)
    assert "AI assistant" in bot.chat[0]  # the notice
    s = session_of(client, mid)
    client.portal.call(s.set_participants, ["Priya Shah", "Sam Lee"])
    assert detail(client, mid)["meeting"]["guests"] == []
    client.portal.call(s.set_participants, ["Priya Shah", "Sam Lee", "Alex Kim (Acme)"])
    m = detail(client, mid)["meeting"]
    assert m["guests"] == ["Alex Kim (Acme)"] and m["guest_mode"] == "notes_only"
    n = len(bot.chat)
    say(client, services, bot, "Hey Lumi, what is the capital of France?")
    assert poll(lambda: len(detail(client, mid)["interactions"]) == 1)
    it = detail(client, mid)["interactions"][0]
    assert it["status"] == "answered" and it["answer"]  # still answered, for the owner's apps
    client.portal.call(bot.chat_from, "Sam Lee", "/recap")
    client.portal.call(bot.chat_from, "Sam Lee", "/doc draft the agenda")
    assert poll(lambda: len(detail(client, mid)["interactions"]) == 3)
    assert client.post(f"/api/meetings/{mid}/recap", json={"post": True}).json()["posted"] is False
    assert len(bot.chat) == n and bot.spoken == []  # nothing reached the call
    stop(client, mid)


def test_calendar_guests_known_at_start_still_get_the_notice(client, services):
    mgr = client.app.state.manager
    m = client.portal.call(functools.partial(mgr.start, url=MEET, guests=["x@partner.io"]))
    assert m["guests"] == ["x@partner.io"] and m["guest_mode"] == "notes_only"
    assert poll(lambda: detail(client, m["id"])["meeting"]["status"] == "in_meeting")
    bot = FakeBot.instances[-1]
    assert poll(lambda: bot.chat and "AI assistant" in bot.chat[0])
    client.portal.call(bot.chat_from, "Alex", "@Lumi what is the capital of France?")
    assert poll(lambda: len(detail(client, m["id"])["interactions"]) == 1)
    assert len(bot.chat) == 1
    stop(client, m["id"])


def test_stay_out_leaves_when_a_guest_joins(client, services):
    client.put("/api/settings", json={"guests": {"mode": "stay_out", "team_names": ["Priya Shah"]}})
    mid, bot = start(client)
    client.portal.call(session_of(client, mid).set_participants, ["Priya Shah", "Alex Kim"])
    assert poll(lambda: detail(client, mid)["meeting"]["status"] == "ended", timeout=10)
    m = detail(client, mid)["meeting"]
    assert m["status_detail"] == "An outside guest joined" and m["guests"] == ["Alex Kim"]


def test_extension_participants_mark_guests(client, services):
    client.put("/api/settings", json={"guests": {"team_names": ["Priya Shah"]}})
    m = client.post("/api/extension/sessions", json={"meeting_url": MEET, "response_policy": "auto"}).json()
    with client.websocket_connect(f"/api/extension/sessions/{m['id']}/stream") as ws:
        ws.receive_json()
        ws.send_json({"type": "participants", "names": ["Priya Shah", "Guest Person"]})
        assert poll(lambda: detail(client, m["id"])["meeting"]["guests"] == ["Guest Person"])
        ws.send_json({"type": "chat", "sender": "Guest Person", "text": "@Lumi what is the capital of France?"})
        for _ in range(300):
            ev = ws.receive_json()
            assert ev["type"] != "send_chat" or "AI assistant" in ev["data"]["text"]  # only the notice
            if ev["type"] == "interaction":
                break
        ws.send_json({"type": "stop"})


# ================================================================== 7. calendar per-event choice
ICS_WITH_ATTENDEES = b"""BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//EN
BEGIN:VEVENT
UID:planning@example.com
SUMMARY:Planning
DTSTART:20261223T150200Z
DTEND:20261223T153000Z
LOCATION:https://meet.google.com/abc-defg-hij
ORGANIZER:mailto:priya@acme.com
ATTENDEE;CN=Priya:mailto:priya@acme.com
ATTENDEE;CN=Sam:MAILTO:Sam@Acme.com
ATTENDEE;CN=Partner:mailto:alex@partner.io
END:VEVENT
END:VCALENDAR
"""


def test_ics_attendees_and_choice_keys():
    (ev,) = parse_ics(ICS_WITH_ATTENDEES, now=T0)
    assert ev.attendees == ["priya@acme.com", "sam@acme.com", "alex@partner.io"]
    assert choice_key_end(ev.choice_key) == ev.end
    assert ev.to_dict()["key"] == ev.choice_key and ev.to_dict()["attendees"] == ev.attendees


def test_event_choice_policy():
    c = CompanionSettings(join_policy="ask")
    assert evaluate(c, "google_meet", choice="join", now=T0)[0] == "join"
    assert evaluate(c, "google_meet", choice="skip", now=T0)[0] == "ignore"
    assert evaluate(CompanionSettings(join_policy="quiet"), "zoom", choice="join", now=T0)[0] == "quiet"
    snoozed = CompanionSettings(snooze_until=(T0 + timedelta(hours=1)).isoformat())
    assert evaluate(snoozed, "zoom", choice="join", now=T0)[0] == "ignore"
    assert evaluate(c, "zoom", choice="join", has_guests=True, guest_mode="stay_out", now=T0) == (
        "never", "Outside guests are invited")
    assert evaluate(c, "zoom", has_guests=True, guest_mode="notes_only", now=T0)[0] == "ask"


@pytest.fixture
def cal(client):
    now = [T0]
    comp = client.app.state.companion
    comp.clock = lambda: now[0]
    comp.calendar.events = parse_ics(ICS_WITH_ATTENDEES, now=T0) + [CalendarEvent(
        uid="z", title="Zoom later", start=T0 + timedelta(hours=2), end=T0 + timedelta(hours=3),
        url="https://acme.zoom.us/j/81234567890?pwd=SECRET", app="zoom")]
    return now


def test_calendar_events_get_key_attendees_guests_and_choice(client, cal):
    client.put("/api/settings", json={"guests": {"team_domains": ["acme.com"]}})
    st = client.get("/api/companion/calendar").json()
    planning, zoom = st["upcoming"]
    assert planning["title"] == "Planning" and planning["has_guests"] is True and planning["lumi"] == "auto"
    assert planning["attendees"] == ["priya@acme.com", "sam@acme.com", "alex@partner.io"] and planning["key"]
    assert zoom["has_guests"] is False and "SECRET" not in json.dumps(st)  # meeting passwords are not shown

    r = client.put(f"/api/companion/calendar/events/{zoom['key']}", json={"lumi": "skip"})
    assert r.status_code == 200 and r.json()["lumi"] == "skip"
    assert client.get("/api/settings").json()["companion"]["event_choices"] == {zoom["key"]: "skip"}
    assert client.put(f"/api/companion/calendar/events/{zoom['key']}", json={"lumi": "never"}).status_code == 422
    assert client.put("/api/companion/calendar/events/unknown-key", json={"lumi": "join"}).status_code == 404
    assert client.put("/api/companion/calendar/events/bad%20key", json={"lumi": "join"}).status_code == 422
    r = client.put(f"/api/companion/calendar/events/{zoom['key']}", json={"lumi": "auto"})
    assert r.json()["lumi"] == "auto" and client.get("/api/settings").json()["companion"]["event_choices"] == {}

    # join: joins when it starts without asking; skip: never offers
    client.put(f"/api/companion/calendar/events/{planning['key']}", json={"lumi": "join"})
    client.put("/api/settings", json={"guests": {"mode": "allow"}, "companion": {"join_mode": "listen_local"}})
    d = client.post("/api/companion/detections", json={"source": "calendar", "app": "google_meet", "url": MEET,
                                                       "title": "Planning"}).json()
    assert d["decision"] == "join" and d["has_guests"] is True and "_guests" not in d
    client.put(f"/api/companion/calendar/events/{zoom['key']}", json={"lumi": "skip"})
    cal[0] = T0 + timedelta(hours=2)
    z = client.post("/api/companion/detections", json={"source": "desktop", "app": "zoom",
                                                       "url": "https://acme.zoom.us/j/81234567890"}).json()
    assert z["decision"] == "ignore" and z["status"] == "ignored"

    # choices are pruned after the event ends
    cal[0] = T0 + timedelta(hours=4)
    client.get("/api/companion/calendar")
    assert client.get("/api/settings").json()["companion"]["event_choices"] == {}


def test_stay_out_never_offers_calendar_meetings_with_guests(client, cal):
    client.put("/api/settings", json={"guests": {"mode": "stay_out", "team_domains": ["acme.com"]},
                                      "companion": {"join_policy": "auto"}})
    d = client.post("/api/companion/detections", json={"source": "desktop", "app": "google_meet", "url": MEET}).json()
    assert d["decision"] == "never" and d["reason"] == "Outside guests are invited" and d["status"] == "ignored"
    assert FakeBot.instances == []


def test_joining_a_calendar_meeting_with_guests_marks_them(client, cal):
    client.put("/api/settings", json={"guests": {"team_domains": ["acme.com"]},
                                      "companion": {"join_policy": "calendar", "join_mode": "participant_bot"}})
    d = client.post("/api/companion/detections", json={"source": "desktop", "app": "google_meet", "url": MEET}).json()
    assert d["status"] == "joined"
    m = detail(client, d["meeting_id"])["meeting"]
    assert m["guests"] == ["alex@partner.io"] and m["guest_mode"] == "notes_only"
    client.post(f"/api/meetings/{m['id']}/stop")


# ================================================================== 8. ask your meetings
async def _seed(services):
    from app.agent.semantic import SemanticMemory
    db = services.db
    a = db.create_meeting(url=MEET, platform="google_meet", bot_name="Lumi", title="Offsite planning", status="ended",
                          running_summary="- Offsite in Lisbon, three days in March\n- Budget capped at 20k",
                          action_items=[{"id": "a1", "text": "Send the venue shortlist", "owner": "Priya", "due": "Friday",
                                         "done": False, "source": "lumi", "edited": False}])
    b = db.create_meeting(url=MEET, platform="google_meet", bot_name="Lumi", title="Hiring sync", status="ended",
                          summary={"title": "Hiring", "overview": "Two backend engineers will be hired in Q1.",
                                   "key_points": [], "decisions": ["Interviews start in January"], "action_items": [],
                                   "open_questions": [], "topics": []})
    old = db.create_meeting(url=MEET, platform="google_meet", bot_name="Lumi", title="Old retro", status="ended",
                            running_summary="- The launch moved to Friday")
    db.update_meeting(old.id, created_at=datetime.now(timezone.utc) - timedelta(days=40))
    lines = [("Priya", "Let's move the product launch to the second week of April.", 12.0),
             ("Sam", "Marketing needs the final screenshots before the launch.", 30.0)]
    mem = SemanticMemory(a.id, services.embedder, services.vector_store, chunk_chars=60, overlap=10)
    for sp, text, off in lines:
        db.add_segment(a.id, speaker=sp, text=text, offset_s=off, source="audio")
        await mem.add_line(sp, text, off)
    await mem.flush()
    return a, b, old


def test_memory_ask_cites_passages_across_meetings(client, services):
    a, b, old = client.portal.call(_seed, services)
    r = client.post("/api/memory/ask", json={"question": "When is the product launch?"})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["searched_meetings"] == 3 and "[1]" in out["answer"]
    (c,) = out["citations"]
    assert c["index"] == 1 and c["meeting_id"] in (a.id, old.id) and c["title"] and c["date"] and c["quote"]
    assert "launch" in c["quote"].lower()

    out = client.post("/api/memory/ask", json={"question": "How many engineers are we hiring?"}).json()
    assert out["citations"][0]["meeting_id"] == b.id and "engineers" in out["citations"][0]["quote"]
    out = client.post("/api/memory/ask", json={"question": "Who sends the venue shortlist?"}).json()
    assert out["citations"][0]["meeting_id"] == a.id and out["citations"][0]["offset_s"] is None

    # filters: only some meetings, only recent days
    out = client.post("/api/memory/ask", json={"question": "launch", "meeting_ids": [b.id]}).json()
    assert out["answer"] == "I couldn't find that in your meetings." and out["citations"] == []
    out = client.post("/api/memory/ask", json={"question": "When did the launch move?", "days": 30}).json()
    assert out["searched_meetings"] == 2 and all(c["meeting_id"] != old.id for c in out["citations"])

    nothing = client.post("/api/memory/ask", json={"question": "What is the capital of Mongolia?"}).json()
    assert nothing == {"answer": "I couldn't find that in your meetings.", "citations": [], "searched_meetings": 3}
    assert client.post("/api/memory/ask", json={"question": ""}).status_code == 422
    assert client.post("/api/memory/ask", json={"question": "x", "days": 0}).status_code == 422


def test_memory_ask_never_invents_citations_and_works_without_embeddings(services):
    class Inventive(FakeLLM):
        async def chat(self, messages, **kw):
            if "### task: memory_answer" in messages[0]["content"]:
                return "The launch is in April [1][7]. Also see [3, 9]."
            return await super().chat(messages, **kw)
    services.llm = Inventive()
    with TestClient(create_app(services=services, bot_factory=factory())) as c:
        c.portal.call(_seed, services)
        services.embedder.fail = True  # no embedding model: keyword search still finds it
        out = c.post("/api/memory/ask", json={"question": "When is the product launch?"}).json()
        n = len(out["citations"])
        assert "[7]" not in out["answer"] and "[9]" not in out["answer"]
        assert all(1 <= cit["index"] <= 6 for cit in out["citations"]) and n >= 1
        cited = {int(x) for x in __import__("re").findall(r"\[(\d+)\]", out["answer"])}
        assert cited == {cit["index"] for cit in out["citations"]}


# ================================================================== 9. migration
def test_migration_0004_upgrades_an_existing_database(tmp_path):
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import create_engine, inspect, text

    from app.db import MIGRATIONS_DIR
    url = f"sqlite:///{tmp_path / 'v2.db'}"
    engine = create_engine(url)
    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR))
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "0003")
        conn.execute(text("INSERT INTO meetings (id, title, url, platform, mode, bot_name, status, status_detail, language, "
                          "translate_to, response_policy, voice_replies, chat_replies, post_translations, created_at, "
                          "running_summary) VALUES ('m1', 'Old', 'u', 'google_meet', 'bot', 'Lumi', 'ended', '', '', '', "
                          "'auto', 1, 1, 0, '2026-12-01 10:00:00', 'old notes')"))
    engine.dispose()
    db = Database(url)
    assert "artifacts" in inspect(db.engine).get_table_names()
    m = db.get_meeting("m1").to_dict()
    assert m["notes"] == "old notes" and m["notes_locked"] is False and m["action_items"] == []
    assert m["guests"] == [] and m["guest_mode"] == "notes_only" and m["tool_grants"] == {}
    art = db.add_artifact("m1", kind="doc", title="T", request="r", requested_by="", status="ready", version=1, error="",
                          content={"markdown": "# T"})
    assert db.artifacts("m1")[0].id == art.id
    assert db.delete_meeting("m1") and db.get_artifact(art.id) is None
