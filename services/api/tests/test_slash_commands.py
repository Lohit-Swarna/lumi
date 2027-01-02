"""Slash commands: the shared list, the meeting chat, the owner's app (live and finished meetings)."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from app.agent import commands as slash
from app.agent.memory import Line
from app.agent.wake import parse_chat_command
from app.services.session import HELP_TEXT

from .test_api import poll
from .test_v4_intelligence import client, detail, pending, sign_in, start  # noqa: F401 (fixtures)


# ------------------------------------------------------------------ the list
def test_every_command_resolves_by_name_and_alias_and_is_in_the_help():
    names = [c.name for c in slash.COMMANDS]
    assert names == ["ask", "summary", "actions", "recap", "translate", "search", "web", "doc", "board", "screen",
                     "stop", "help"]
    help_in_call = slash.help_text("Lumi")
    for c in slash.COMMANDS:
        assert slash.resolve(f"/{c.name}")[0] is c
        for a in c.aliases:
            assert slash.resolve(f"/{a} x") == (c, "x")
        assert f"/{c.name}" in help_in_call and f"/{c.name}" in HELP_TEXT
    assert slash.resolve("/TR hi hello there") == (slash.BY_NAME["translate"], "hi hello there")
    assert slash.resolve("/nope") is None and slash.resolve("hello /summary") is None
    assert parse_chat_command("/todo", "Lumi").command == "actions"
    assert parse_chat_command("/followup", "Lumi").command == "recap"
    assert parse_chat_command("/google lisbon weather", "Lumi").command == "web"
    # the rules in calls
    rules = {c.name: c.guests for c in slash.COMMANDS}
    assert rules["stop"] == "yes" and rules["recap"] == "owner_only" and rules["web"] == "owner_ok"
    assert rules["summary"] == rules["actions"] == rules["doc"] == rules["board"] == "owner_ok"


def test_the_commands_endpoint(client):  # noqa: F811
    cmds = client.get("/api/commands").json()["commands"]
    assert [c["name"] for c in cmds][:3] == ["ask", "summary", "actions"]
    tr = next(c for c in cmds if c["name"] == "translate")
    assert tr["usage"] == "<language> [text]" and "tr" in tr["aliases"]


def test_recent_text_keeps_the_last_minutes_and_skips_commands():
    now = datetime(2027, 1, 2, 10, 0, tzinfo=timezone.utc)
    lines = [Line("Priya", "old news", at=now - timedelta(minutes=10)),
             Line("Sam", "/summary", at=now - timedelta(minutes=1)),
             Line("Sam", "We ship on Friday", at=now - timedelta(minutes=2)),
             Line("Priya", "Great", at=now)]
    assert slash.recent_text(lines, now=now) == "Sam: We ship on Friday\nPriya: Great"
    assert slash.recent_text(lines, now=now, max_chars=12) == "Priya: Great"  # the newest kept


def test_find_in_transcript_matches_words_in_time_order():
    segs = [SimpleNamespace(speaker="Priya", text="The budget is 40k", offset_s=65),
            SimpleNamespace(speaker="Sam", text="/search budget", offset_s=70),
            SimpleNamespace(speaker="Sam", text="Lunch at noon", offset_s=80),
            SimpleNamespace(speaker="Alex", text="We cut the marketing budget", offset_s=3700)]
    found = slash.find_in_transcript(segs, "budget")
    assert [s.speaker for s in found] == ["Priya", "Alex"]
    reply = slash.search_reply(found, "budget")
    assert "- 1:05 Priya: The budget is 40k" in reply and "- 1:01:40 Alex:" in reply
    assert slash.search_reply([], "pricing") == "I couldn't find \"pricing\" earlier in this meeting."
    assert slash.split_translate("hi") == ("hi", "") and slash.split_translate("es, see you") == ("es", "see you")


# ------------------------------------------------------------------ in the call
def test_search_and_translate_in_the_call(client, services):  # noqa: F811
    mid, bot = start(client, voice_replies=False)
    client.portal.call(bot.chat_from, "Priya", "The launch budget is forty thousand.")
    client.portal.call(bot.chat_from, "Sam", "Sounds good, let's keep it.")
    client.portal.call(bot.chat_from, "Sam", "/search budget")
    assert poll(lambda: any(c.startswith("Earlier in this meeting") for c in bot.chat))
    reply = next(c for c in bot.chat if c.startswith("Earlier in this meeting"))
    assert "Priya: The launch budget is forty thousand." in reply and "Sounds good" not in reply
    # /translate <language> with no text: the last few minutes, not just the last line
    client.portal.call(bot.chat_from, "Sam", "/translate hi")
    assert poll(lambda: any(c.startswith("(Hindi)") for c in bot.chat))
    sent = [m[-1]["content"] for m in services.llm.calls if "translat" in m[0]["content"].lower()][-1]
    assert "forty thousand" in sent and "Sounds good" in sent and "/search" not in sent
    client.portal.call(bot.chat_from, "Sam", "/translate")
    assert poll(lambda: any(c.startswith("Type /translate <language> [text]") for c in bot.chat))
    client.portal.call(bot.chat_from, "Sam", "/help")
    assert poll(lambda: any("/actions" in c and "/web" in c for c in bot.chat))
    client.post(f"/api/meetings/{mid}/stop")


def test_a_guests_recap_is_refused_and_the_owners_is_a_private_draft(client, services):  # noqa: F811
    sign_in(services)
    mid, bot = start(client, voice_replies=False)
    client.portal.call(bot.chat_from, "Priya", "/recap")  # Priya is a guest: only the owner gets the draft
    assert poll(lambda: any("Only Lohitt can ask me to draft the follow-up email." == c for c in bot.chat))
    assert detail(client, mid)["interactions"] == [] and pending(client, mid) == []
    # the owner, from their app: a private draft, nothing posted in the call, nothing sent
    n = len(bot.chat)
    r = client.post(f"/api/meetings/{mid}/ask", json={"question": "/recap"}).json()
    assert r["answer"].startswith("Follow-up email draft") and "Subject:" in r["answer"]
    assert len(bot.chat) == n
    client.post(f"/api/meetings/{mid}/stop")


def test_a_guests_summary_waits_for_the_owner(client, services):  # noqa: F811
    sign_in(services)
    mid, bot = start(client, voice_replies=False)
    client.portal.call(bot.chat_from, "Priya", "/actions")
    assert poll(lambda: len(pending(client, mid)) == 1)
    assert pending(client, mid)[0]["tool"] == "share_recap"
    client.post(f"/api/meetings/{mid}/tool-approvals/{pending(client, mid)[0]['id']}", json={"decision": "deny"})
    assert poll(lambda: any("didn't OK sharing a recap" in c for c in bot.chat))
    assert not any(c.startswith("Open action items") or c.startswith("No open action") for c in bot.chat)
    client.post(f"/api/meetings/{mid}/stop")


def test_anyone_can_stop_with_the_alias(client, services):  # noqa: F811
    sign_in(services)
    mid, bot = start(client)
    client.portal.call(bot.chat_from, "Priya", "/stoplistening")
    assert poll(lambda: detail(client, mid)["meeting"]["status"] == "ended")


# ------------------------------------------------------------------ the owner's app
def test_commands_in_the_apps_ask_box_are_private_unless_posted(client, services):  # noqa: F811
    mid, bot = start(client, voice_replies=False)
    client.put(f"/api/meetings/{mid}/action-items", json={"items": [{"text": "Book flights", "owner": "Sam"}]})
    client.portal.call(bot.chat_from, "Priya", "We agreed on Lisbon for the offsite.")
    n = len(bot.chat)
    a = client.post(f"/api/meetings/{mid}/ask", json={"question": "/actions"}).json()
    assert a["answer"] == "Open action items:\n- Sam: Book flights"
    s = client.post(f"/api/meetings/{mid}/ask", json={"question": "/summary"}).json()
    assert s["answer"].startswith("Notes so far:")
    h = client.post(f"/api/meetings/{mid}/ask", json={"question": "/help"}).json()
    assert "/translate <language> [text]" in h["answer"]
    f = client.post(f"/api/meetings/{mid}/ask", json={"question": "/search Lisbon"}).json()
    assert "Priya: We agreed on Lisbon" in f["answer"]
    assert len(bot.chat) == n  # none of it went into the call
    p = client.post(f"/api/meetings/{mid}/ask", json={"question": "/actions", "broadcast": True}).json()
    assert poll(lambda: bot.chat[-1] == p["answer"])
    client.post(f"/api/meetings/{mid}/stop")
    assert poll(lambda: detail(client, mid)["meeting"]["status"] == "ended")

    # a finished meeting answers from what was stored
    done = client.post(f"/api/meetings/{mid}/ask", json={"question": "/actions"}).json()
    assert "Book flights" in done["answer"]
    found = client.post(f"/api/meetings/{mid}/ask", json={"question": "/find offsite"}).json()
    assert "Lisbon" in found["answer"]
    tr = client.post(f"/api/meetings/{mid}/ask", json={"question": "/translate es"}).json()
    assert tr["answer"].startswith("(Spanish)") and "Lisbon" in tr["answer"]
    st = client.post(f"/api/meetings/{mid}/ask", json={"question": "/stop"}).json()
    assert st["answer"] == "This meeting has ended."
