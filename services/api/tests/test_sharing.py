"""Sharing (docs/integrations/sharing.md): what a share holds, how each place draws it, where keys are
kept, and the preview-then-send API against stand-in Slack, Notion, Linear, Jira, GitHub and Todoist."""
from __future__ import annotations

import json
import os
import stat
from datetime import datetime, timezone
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.security import AuthManager, extension_scope_allows
from app.sharing import content, render
from app.sharing.connections import ConnectionStore
from app.sharing.providers import PROVIDERS, ShareError, notion_page_id

MEET = "https://meet.google.com/abc-defg-hij"
WEBHOOK = "https://hooks.slack.com/services/T000/B000/XXXX"
NOTION_PAGE = "https://www.notion.so/acme/Meeting-notes-0123456789abcdef0123456789abcdef?pvs=4"
ITEMS = [
    {"id": "a1", "text": "Send the venue contract", "owner": "Priya", "due": "2027-01-08", "done": False},
    {"id": "a2", "text": "Book flights", "owner": "", "due": "Friday", "done": False},
    {"id": "a3", "text": "Already done", "owner": "Sam", "due": "", "done": True},
]
SUMMARY = {"title": "Offsite planning", "overview": "We picked Lisbon for the offsite.", "key_points": ["Budget is fine"],
           "decisions": ["Lisbon in March"], "action_items": [], "open_questions": ["Who books the dinner?"], "topics": []}


def meeting(services, **kw):
    fields = dict(url=MEET, platform="google_meet", bot_name="Lumi", title="Offsite planning", status="ended",
                  participants=["Priya", "Sam"], running_summary="- Lisbon over Porto\n- <!channel> ping test",
                  action_items=[dict(i) for i in ITEMS], summary=dict(SUMMARY),
                  started_at=datetime(2027, 1, 2, 9, 0, tzinfo=timezone.utc))
    fields.update(kw)
    return services.db.create_meeting(**fields)


def fake_meeting(**kw):
    base = dict(id="m1", title="Offsite planning", summary=dict(SUMMARY), running_summary="- Lisbon over Porto",
                action_items=[dict(i) for i in ITEMS], guests=[], created_at=datetime(2027, 1, 2, tzinfo=timezone.utc),
                started_at=datetime(2027, 1, 2, 9, 0, tzinfo=timezone.utc))
    base.update(kw)
    return SimpleNamespace(**base)


# ------------------------------------------------------------------ content
def test_default_parts_leave_out_notes_docs_and_transcript_when_there_is_a_summary():
    m = fake_meeting()
    inc = content.default_include(m)
    assert inc == {"summary": True, "decisions": True, "action_items": True, "questions": True,
                   "notes": False, "docs": False, "transcript": False}
    assert content.default_include(fake_meeting(summary={}))["notes"] is True  # live notes when no summary yet
    c = content.build(m, inc)
    assert c.overview.startswith("We picked Lisbon") and c.decisions == ["Lisbon in March"]
    assert [i["id"] for i in c.action_items] == ["a1", "a2"]  # done items are never shared
    assert c.notes == "" and c.transcript == [] and c.date == "Jan 2, 2027"


def test_only_ticked_parts_and_chosen_items():
    m = fake_meeting()
    inc = content.normalize_include(m, {"summary": False, "questions": False, "bogus": True})
    assert "bogus" not in inc
    c = content.build(m, inc, item_ids=["a2"])
    assert c.overview == "" and c.questions == [] and [i["text"] for i in c.action_items] == ["Book flights"]


def test_transcript_and_docs_only_when_ticked():
    m = fake_meeting()
    segs = [SimpleNamespace(speaker="Priya", text="Lisbon it is", source="audio"),
            SimpleNamespace(speaker="Lumi", text="Noted.", source="assistant")]
    arts = [SimpleNamespace(kind="doc", title="Plan", status="ready", content={"markdown": "# Steps\n- Book"}),
            SimpleNamespace(kind="doc", title="Draft", status="drafting", content={"markdown": "wip"})]
    c = content.build(m, content.normalize_include(m, {"docs": True, "transcript": True}), artifacts=arts, segments=segs)
    assert c.transcript == [("Priya", "Lisbon it is")]  # Lumi's own lines are not the meeting
    assert c.docs == [("Plan", "# Steps\n- Book")]


def test_older_meeting_uses_the_summary_action_items():
    m = fake_meeting(action_items=[], summary={**SUMMARY, "action_items": [{"task": "Call the hotel", "owner": "Sam"}]})
    assert content.open_action_items(m) == [{"id": "summary-0", "text": "Call the hotel", "owner": "Sam", "due": ""}]


# ------------------------------------------------------------------ renderers
def test_markdown():
    m = fake_meeting()
    md = render.to_markdown(content.build(m, content.normalize_include(m, {"notes": True})))
    assert md.startswith("# Offsite planning\n\nJan 2, 2027")
    assert "## Decisions\n\n- Lisbon in March" in md
    assert "- [ ] Priya: Send the venue contract (due 2027-01-08)" in md and "Already done" not in md
    assert "## Notes" in md and "No audio was recorded" in md


def test_slack_escapes_mentions_and_stays_within_limits():
    m = fake_meeting(running_summary="<!channel> hello & <@U123>\n" + ("word " * 2000))
    payload = render.to_slack(content.build(m, content.normalize_include(m, {"notes": True})))
    text = json.dumps(payload)
    assert "<!channel>" not in text and "&lt;!channel&gt;" in text and "&lt;@U123&gt;" in text
    assert payload["text"].startswith("Meeting notes: Offsite planning")
    assert len(payload["blocks"]) <= 50
    for b in payload["blocks"]:
        if b["type"] == "section":
            assert len(b["text"]["text"]) <= 3000


def test_slack_cuts_very_long_shares_with_a_note():
    m = fake_meeting(running_summary="\n".join(f"- point {n} " + "x" * 2800 for n in range(80)))
    payload = render.to_slack(content.build(m, content.normalize_include(m, {"notes": True})))
    assert len(payload["blocks"]) <= 50 and "The rest is in Lumi" in json.dumps(payload)


def test_notion_blocks():
    m = fake_meeting(running_summary="# Venue\n- Lisbon\n- [x] booked\n" + "y" * 4500)
    blocks = render.to_notion_blocks(content.build(m, content.normalize_include(m, {"notes": True})))
    kinds = [b["type"] for b in blocks]
    assert "heading_2" in kinds and "to_do" in kinds and "bulleted_list_item" in kinds and "heading_3" in kinds
    for b in blocks:
        for rt in b[b["type"]]["rich_text"]:
            assert len(rt["text"]["content"]) <= 2000
    checked = [b["to_do"]["checked"] for b in blocks if b["type"] == "to_do"]
    assert True in checked and False in checked


def test_html_for_google_docs_is_escaped():
    m = fake_meeting(title="Q1 <script>alert(1)</script>", running_summary="- **Bold** & <b>raw</b>")
    out = render.to_html(content.build(m, content.normalize_include(m, {"notes": True})))
    assert "<script>" not in out and "&lt;script&gt;" in out and "<strong>Bold</strong>" in out and "&lt;b&gt;" in out


def test_task_text():
    c = content.build(fake_meeting(), {"action_items": True})
    a1, a2 = c.action_items
    assert render.iso_due(a1) == "2027-01-08" and render.iso_due(a2) is None  # never a date guessed from words
    d = render.task_description(a2, c)
    assert "Offsite planning" in d and "Due, as said in the meeting: Friday" in d


# ------------------------------------------------------------------ providers: config
def test_notion_page_ids():
    want = "01234567-89ab-cdef-0123-456789abcdef"
    assert notion_page_id(NOTION_PAGE) == want
    assert notion_page_id("0123456789abcdef0123456789abcdef") == want
    assert notion_page_id(want) == want
    assert notion_page_id("https://www.notion.so/nothing-here") is None


def test_credentials_only_go_to_the_providers_own_host():
    slack, jira, gh = PROVIDERS["slack"], PROVIDERS["jira"], PROVIDERS["github"]
    assert slack.clean({"webhook_url": WEBHOOK})["webhook_url"] == WEBHOOK
    for bad in ("http://hooks.slack.com/services/x", "https://hooks.slack.com.evil.example/services/x",
                "https://example.com/services/x"):
        with pytest.raises(ShareError):
            slack.clean({"webhook_url": bad})
    assert jira.clean({"site": "https://acme.atlassian.net/jira", "email": "a@b.co", "api_token": "t",
                       "project": "ops"})["site"] == "acme.atlassian.net"
    with pytest.raises(ShareError):
        jira.clean({"site": "acme.atlassian.net.evil.example", "email": "a@b.co", "api_token": "t", "project": "OPS"})
    assert gh.clean({"token": "t", "repo": "https://github.com/acme/app"})["repo"] == "acme/app"
    with pytest.raises(ShareError):
        gh.clean({"token": "t", "repo": "acme"})


def test_connection_file_is_private_and_secrets_are_never_returned(tmp_path):
    store = ConnectionStore(tmp_path)
    store.put("slack", {"webhook_url": WEBHOOK, "channel": "#team"})
    if os.name == "posix":
        assert stat.S_IMODE(store.path.stat().st_mode) == 0o600
    pub = PROVIDERS["slack"].public(store.get("slack"))
    assert pub["values"]["webhook_url"] == "" and pub["secrets_set"]["webhook_url"] is True
    assert WEBHOOK not in json.dumps(pub) and pub["destination"] == "Slack #team"
    # an empty secret keeps the saved one (the form never shows it)
    kept = PROVIDERS["slack"].clean({"webhook_url": "", "channel": "team"}, store.get("slack"))
    assert kept["webhook_url"] == WEBHOOK


# ------------------------------------------------------------------ API against stand-in services
class FakeApis:
    """Stand-ins for the providers' official APIs, recording every request."""

    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.fail: dict[str, int] = {}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        host, path = request.url.host, request.url.path
        if host in self.fail:
            return httpx.Response(self.fail[host], json={"message": "no"})
        body = json.loads(request.content or b"{}") if request.method != "GET" else {}
        if host == "hooks.slack.com":
            return httpx.Response(200, text="ok")
        if host == "api.notion.com":
            if request.method == "GET":
                return httpx.Response(200, json={"properties": {"title": {"type": "title", "title": [{"plain_text": "Meeting notes"}]}}})
            if path == "/v1/pages":
                return httpx.Response(200, json={"id": "page-1", "url": "https://www.notion.so/Offsite-page1"})
            return httpx.Response(200, json={"results": []})
        if host == "api.linear.app":
            if "teams" in body["query"]:
                return httpx.Response(200, json={"data": {"teams": {"nodes": [{"id": "t1", "key": "ENG", "name": "Engineering"}]}}})
            n = sum(1 for c in self.calls if c.url.host == "api.linear.app" and b"issueCreate" in c.content)
            return httpx.Response(200, json={"data": {"issueCreate": {"success": True, "issue": {
                "identifier": f"ENG-{n}", "url": f"https://linear.app/acme/issue/ENG-{n}"}}}})
        if host == "acme.atlassian.net":
            if request.method == "GET":
                return httpx.Response(200, json={"key": "OPS"})
            return httpx.Response(201, json={"key": "OPS-7", "self": "https://acme.atlassian.net/rest/api/3/issue/1"})
        if host == "api.github.com":
            if request.method == "GET":
                return httpx.Response(200, json={"full_name": "acme/app", "has_issues": True})
            return httpx.Response(201, json={"number": 12, "html_url": "https://github.com/acme/app/issues/12"})
        if host == "api.todoist.com":
            if request.method == "GET":
                return httpx.Response(200, json={"results": [{"id": "p1", "name": "Work"}]})
            return httpx.Response(200, json={"id": "t9", "url": "https://app.todoist.com/app/task/t9"})
        return httpx.Response(404)

    def to(self, host: str) -> list[httpx.Request]:
        return [c for c in self.calls if c.url.host == host]


@pytest.fixture
def apis():
    return FakeApis()


@pytest.fixture
def client(services, apis):
    with TestClient(create_app(services=services)) as c:
        c.app.state.share_transport = httpx.MockTransport(apis)
        yield c


def share(client, mid, target, **kw):
    pv = client.post(f"/api/meetings/{mid}/share/preview", json={"target": target, **kw})
    assert pv.status_code == 200, pv.text
    r = client.post(f"/api/meetings/{mid}/share", json={"target": target, "preview_id": pv.json()["preview_id"], **kw})
    return pv.json(), r


def test_connections_api(client, services):
    r = client.get("/api/sharing/connections").json()["connections"]
    assert {c["id"] for c in r} == {"slack", "notion", "linear", "jira", "github", "todoist", "discord", "confluence",
                                    "asana", "trello", "clickup", "hubspot", "salesforce", "webhook"}
    assert not any(c["connected"] for c in r)
    bad = client.put("/api/sharing/connections/slack", json={"values": {"webhook_url": "https://example.com/x"}})
    assert bad.status_code == 400 and "Slack webhook" in bad.json()["detail"]
    ok = client.put("/api/sharing/connections/slack", json={"values": {"webhook_url": WEBHOOK, "channel": "team"}})
    assert ok.status_code == 200 and ok.json()["connected"] and WEBHOOK not in ok.text
    listed = client.get("/api/sharing/connections").text
    assert WEBHOOK not in listed and "XXXX" not in listed
    assert client.post("/api/sharing/connections/slack/test").json()["ok"] is True
    assert client.put("/api/sharing/connections/nope", json={"values": {}}).status_code == 404
    assert client.delete("/api/sharing/connections/slack").status_code == 204
    assert not [c for c in client.get("/api/sharing/connections").json()["connections"] if c["connected"]]


def test_local_targets_are_previewed_never_sent(client, services, apis):
    m = meeting(services)
    md = client.post(f"/api/meetings/{m.id}/share/preview", json={"target": "markdown"}).json()
    assert md["kind"] == "copy" and md["markdown"].startswith("# Offsite planning")
    gd = client.post(f"/api/meetings/{m.id}/share/preview", json={"target": "google_docs"}).json()
    assert "<h1>Offsite planning</h1>" in gd["html"]
    r = client.post(f"/api/meetings/{m.id}/share", json={"target": "google_docs", "preview_id": gd["preview_id"]})
    assert r.status_code == 400 and apis.calls == []
    assert client.post("/api/meetings/nope/share/preview", json={"target": "markdown"}).status_code == 404
    assert client.post(f"/api/meetings/{m.id}/share/preview", json={"target": "fax"}).status_code == 404


def test_slack_share_sends_exactly_the_preview(client, services, apis):
    m = meeting(services, guests=["sam@partner.example"])
    client.put("/api/sharing/connections/slack", json={"values": {"webhook_url": WEBHOOK, "channel": "#team"}})
    pv, r = share(client, m.id, "slack", include={"notes": True})
    assert r.status_code == 200, r.text
    assert pv["destination"] == "Slack #team" and any("outside your team" in w for w in pv["warnings"])
    (call,) = apis.to("hooks.slack.com")
    assert str(call.url) == WEBHOOK
    sent = json.loads(call.content)
    assert "Lisbon over Porto" in json.dumps(sent) and "&lt;!channel&gt;" in json.dumps(sent)
    assert r.json()["message"] == "Posted to Slack #team."
    hist = client.get(f"/api/meetings/{m.id}/shares").json()["shares"]
    assert hist[0]["target"] == "slack" and hist[0]["destination"] == "Slack #team"


def test_send_refuses_when_the_notes_changed_since_the_preview(client, services, apis):
    m = meeting(services)
    client.put("/api/sharing/connections/slack", json={"values": {"webhook_url": WEBHOOK}})
    pv = client.post(f"/api/meetings/{m.id}/share/preview", json={"target": "slack"}).json()
    services.db.update_meeting(m.id, summary={**SUMMARY, "overview": "Something new"})
    r = client.post(f"/api/meetings/{m.id}/share", json={"target": "slack", "preview_id": pv["preview_id"]})
    assert r.status_code == 409 and "changed" in r.json()["detail"]
    r = client.post(f"/api/meetings/{m.id}/share", json={"target": "slack", "preview_id": ""})
    assert r.status_code == 409 and apis.calls == []


def test_not_set_up_means_nothing_is_sent(client, services, apis):
    m = meeting(services)
    pv = client.post(f"/api/meetings/{m.id}/share/preview", json={"target": "notion"}).json()
    assert pv["connected"] is False and any("isn't set up" in w for w in pv["warnings"])
    r = client.post(f"/api/meetings/{m.id}/share", json={"target": "notion", "preview_id": pv["preview_id"]})
    assert r.status_code == 409 and apis.calls == []


def test_notion_page_with_more_than_100_blocks(client, services, apis):
    m = meeting(services, running_summary="\n".join(f"- point {n}" for n in range(150)))
    r = client.put("/api/sharing/connections/notion", json={"values": {"token": "ntn_secret", "parent": NOTION_PAGE}})
    assert r.status_code == 200 and "ntn_secret" not in r.text
    assert client.post("/api/sharing/connections/notion/test").json()["message"].endswith("“Meeting notes”.")
    pv, r = share(client, m.id, "notion", include={"notes": True})
    assert r.status_code == 200 and r.json()["url"] == "https://www.notion.so/Offsite-page1"
    create, *more = [c for c in apis.to("api.notion.com") if c.method != "GET"]
    body = json.loads(create.content)
    assert create.headers["Authorization"] == "Bearer ntn_secret" and create.headers["Notion-Version"]
    assert body["parent"] == {"type": "page_id", "page_id": "01234567-89ab-cdef-0123-456789abcdef"}
    assert body["properties"]["title"]["title"][0]["text"]["content"] == "Offsite planning"
    assert len(body["children"]) == 100 and more and all(c.method == "PATCH" for c in more)
    assert sum(len(json.loads(c.content)["children"]) for c in more) + 100 == len(render.to_notion_blocks(
        content.build(services.db.get_meeting(m.id), content.normalize_include(services.db.get_meeting(m.id), {"notes": True}))))


@pytest.mark.parametrize("provider,values,host,want_url", [
    ("linear", {"api_key": "lin_api_x", "team": "eng"}, "api.linear.app", "https://linear.app/acme/issue/ENG-1"),
    ("jira", {"site": "acme.atlassian.net", "email": "me@acme.example", "api_token": "tok", "project": "OPS"},
     "acme.atlassian.net", "https://acme.atlassian.net/browse/OPS-7"),
    ("github", {"token": "github_pat_x", "repo": "acme/app"}, "api.github.com", "https://github.com/acme/app/issues/12"),
    ("todoist", {"token": "td", "project_id": "p1"}, "api.todoist.com", "https://app.todoist.com/app/task/t9"),
])
def test_action_items_become_tasks(client, services, apis, provider, values, host, want_url):
    m = meeting(services)
    assert client.put(f"/api/sharing/connections/{provider}", json={"values": values}).status_code == 200
    assert client.post(f"/api/sharing/connections/{provider}/test").json()["ok"] is True
    pv, r = share(client, m.id, provider, item_ids=["a1"])
    assert r.status_code == 200, r.text
    assert pv["kind"] == "tasks" and [t["title"] for t in pv["tasks"]] == ["Send the venue contract"]
    assert [i["id"] for i in pv["all_items"]] == ["a1", "a2"]
    assert pv["include"] == {k: k == "action_items" for k in pv["include"]}  # tasks carry nothing else
    posts = [c for c in apis.to(host) if c.method == "POST" and (provider != "linear" or b"issueCreate" in c.content)]
    assert len(posts) == 1
    body = posts[0].content.decode()
    assert "Send the venue contract" in body and "Offsite planning" in body and "Lisbon over Porto" not in body
    assert "2027-01-08" in body  # an ISO due date becomes the task's date
    assert r.json()["url"] == want_url and r.json()["message"].startswith("Added 1 task")


def test_all_open_items_by_default_and_partial_failure_is_reported(client, services, apis):
    m = meeting(services)
    client.put("/api/sharing/connections/github", json={"values": {"token": "t", "repo": "acme/app"}})
    pv, r = share(client, m.id, "github")
    assert r.status_code == 200 and len(r.json()["links"]) == 2 and r.json()["url"] is None
    apis.fail["api.github.com"] = 401
    pv, r = share(client, m.id, "github")
    assert r.status_code == 502 and "didn't accept the key" in r.json()["detail"]
    assert client.post("/api/sharing/connections/github/test").json() == {
        "ok": False, "message": "GitHub Issues didn't accept the key. Check it in Settings > Sharing."}


def test_no_open_items_means_no_task_share(client, services, apis):
    m = meeting(services, action_items=[dict(ITEMS[2])])
    client.put("/api/sharing/connections/todoist", json={"values": {"token": "t"}})
    pv, r = share(client, m.id, "todoist")
    assert pv["empty"] is True and r.status_code == 400 and apis.calls == []


def test_sharing_needs_the_full_token(services):
    for method, path in (("GET", "/api/sharing/connections"), ("PUT", "/api/sharing/connections/slack"),
                         ("POST", "/api/meetings/m1/share"), ("POST", "/api/meetings/m1/share/preview"),
                         ("GET", "/api/meetings/m1/shares")):
        assert not extension_scope_allows(method, path), (method, path)
    services.settings.api_token = "full-token"
    services.settings.extension_token = "ext-token"
    services.auth = AuthManager(services.settings)
    with TestClient(create_app(services=services)) as c:
        assert c.get("/api/sharing/connections", headers={"Authorization": "Bearer ext-token"}).status_code == 401
        assert c.get("/api/sharing/connections", headers={"Authorization": "Bearer full-token"}).status_code == 200


def test_delete_all_my_data_forgets_connections_and_history(client, services, apis):
    m = meeting(services)
    client.put("/api/sharing/connections/slack", json={"values": {"webhook_url": WEBHOOK}})
    share(client, m.id, "slack")
    path = services.settings.data_dir / "share-connections.json"
    assert path.exists()
    assert client.post("/api/account/delete-all-data").status_code == 204
    assert not path.exists()
    assert not any(c["connected"] for c in client.get("/api/sharing/connections").json()["connections"])
    assert services.db.get_settings().get("share_log") == {}
