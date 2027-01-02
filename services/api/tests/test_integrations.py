"""More sharing places (docs/integrations/sharing.md): Discord, Confluence, Asana, Trello, ClickUp, HubSpot,
Salesforce and webhooks for Zapier or Make, against stand-ins for their official APIs. Same promise as
test_sharing.py: a preview first, only the ticked parts, keys only to each service's own host."""
from __future__ import annotations

import hashlib
import hmac
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.sharing import content, render
from app.sharing.integrations import (asana_project_gid, confluence_page_id, discord_escape, to_discord,
                                      trello_board, webhook_host_ok)
from app.sharing.providers import PROVIDERS, ShareError

from .test_sharing import ITEMS, fake_meeting, meeting, share

DISCORD = "https://discord.com/api/webhooks/123456789012345678/abcDEF_-123"
ZAP = "https://hooks.zapier.com/hooks/catch/123/abc/"
TRELLO_KEY = "0123456789abcdef0123456789abcdef"


class FakeApis:
    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.fail: dict[str, int] = {}
        self.confluence_dupe = False

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        host, path, method = request.url.host, request.url.path, request.method
        if host in self.fail:
            return httpx.Response(self.fail[host], json={"message": "no"})
        body = json.loads(request.content) if method == "POST" and request.headers.get("content-type", "").startswith("application/json") else {}
        if host == "discord.com":
            if method == "GET":
                return httpx.Response(200, json={"name": "Lumi notes", "channel_id": "1"})
            return httpx.Response(200, json={"id": "m1", "channel_id": "1"})
        if host == "acme.atlassian.net":
            if path.endswith("/spaces"):
                return httpx.Response(200, json={"results": [{"id": "65", "key": "TEAM", "name": "Team space"}]})
            if method == "GET":
                return httpx.Response(200, json={"id": "4242", "title": "Meeting notes"})
            if self.confluence_dupe and "UTC" not in body["title"]:
                return httpx.Response(400, json={"errors": [{"title": "A page with this title already exists"}]})
            return httpx.Response(200, json={"id": "777", "_links": {"webui": "/spaces/TEAM/pages/777/Offsite",
                                                                     "base": "https://acme.atlassian.net/wiki"}})
        if host == "app.asana.com":
            if method == "GET":
                return httpx.Response(200, json={"data": {"gid": "1201", "name": "Launch"}})
            return httpx.Response(201, json={"data": {"gid": "55", "permalink_url": "https://app.asana.com/0/1201/55"}})
        if host == "api.trello.com":
            if method == "GET":
                return httpx.Response(200, json=[{"id": "l1", "name": "Backlog"}, {"id": "l2", "name": "To Do"}])
            return httpx.Response(200, json={"id": "c1", "shortUrl": "https://trello.com/c/Xy12ab34"})
        if host == "api.clickup.com":
            if method == "GET":
                return httpx.Response(200, json={"id": "901", "name": "Sprint"})
            return httpx.Response(200, json={"id": "86a1", "url": "https://app.clickup.com/t/86a1"})
        if host == "api.hubapi.com":
            if method == "GET":
                return httpx.Response(200, json={"id": "42", "results": []})
            return httpx.Response(201, json={"id": "n1"})
        if host == "acme.my.salesforce.com":
            if path == "/services/oauth2/token":
                return httpx.Response(200, json={"access_token": "00Dsession", "instance_url": "https://acme.my.salesforce.com"})
            if method == "GET":
                return httpx.Response(200, json={"name": "Task"})
            return httpx.Response(201, json={"id": "00T5g00000AbCdEFGH", "success": True})
        if host == "hooks.zapier.com":
            return httpx.Response(200, json={"status": "success"})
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


def connect(client, provider, values):
    r = client.put(f"/api/sharing/connections/{provider}", json={"values": values})
    assert r.status_code == 200, r.text
    t = client.post(f"/api/sharing/connections/{provider}/test").json()
    assert t["ok"] is True, t
    return r.json(), t


# ------------------------------------------------------------------ addresses and keys
def test_links_and_ids_are_read_from_what_people_paste():
    assert asana_project_gid("https://app.asana.com/0/120123456789/list") == "120123456789"
    assert asana_project_gid("https://app.asana.com/1/111/project/120123456789/board") == "120123456789"
    assert asana_project_gid("nope") is None
    assert trello_board("https://trello.com/b/AbCd1234/launch") == "AbCd1234"
    assert trello_board("https://trello.com.evil.example/b/AbCd1234/x") is None
    assert confluence_page_id("https://acme.atlassian.net/wiki/spaces/TEAM/pages/98765/Notes") == "98765"
    assert confluence_page_id("https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=98765") == "98765"


def test_keys_only_go_to_each_services_own_host():
    d, conf, sf, wh = PROVIDERS["discord"], PROVIDERS["confluence"], PROVIDERS["salesforce"], PROVIDERS["webhook"]
    assert d.clean({"webhook_url": DISCORD + "/"})["webhook_url"] == DISCORD
    for bad in ("http://discord.com/api/webhooks/1/x", "https://discord.com.evil.example/api/webhooks/1/x",
                "https://evil.example/api/webhooks/1/x", "https://discord.com/api/users/1"):
        with pytest.raises(ShareError):
            d.clean({"webhook_url": bad})
    with pytest.raises(ShareError):
        conf.clean({"site": "acme.atlassian.net.evil.example", "email": "a@b.co", "api_token": "t", "space": "TEAM"})
    assert sf.clean({"domain": "https://acme.my.salesforce.com/", "client_id": "k", "client_secret": "s"})["domain"] == "acme.my.salesforce.com"
    for bad in ("acme.salesforce.com.evil.example", "login.salesforce.com", "acme.my.salesforce.com.evil.example"):
        with pytest.raises(ShareError):
            sf.clean({"domain": bad, "client_id": "k", "client_secret": "s"})
    with pytest.raises(ShareError):
        PROVIDERS["hubspot"].clean({"token": "pat", "record_type": "ticket", "record_id": "1"})
    with pytest.raises(ShareError):
        PROVIDERS["trello"].clean({"api_key": "short", "token": "t", "board": "https://trello.com/b/AbCd1234/x"})
    assert wh.clean({"url": ZAP})["url"] == ZAP


@pytest.mark.parametrize("url", ["http://hooks.zapier.com/x", "https://localhost/x", "https://127.0.0.1/x",
                                 "https://10.0.0.5/hook", "https://192.168.1.2/hook", "https://[::1]/x",
                                 "https://169.254.169.254/latest", "https://nas.local/hook", "https://intranet/hook",
                                 "https://user:pw@hooks.zapier.com/x"])
def test_webhooks_never_go_to_this_computer_or_a_private_network(url):
    with pytest.raises(ShareError):
        PROVIDERS["webhook"].clean({"url": url})


def test_public_hosts_are_fine_for_webhooks():
    assert webhook_host_ok("hook.eu1.make.com") and webhook_host_ok("8.8.8.8") and not webhook_host_ok("10.1.2.3")


def test_discord_messages_ping_nobody_and_stay_within_limits():
    assert discord_escape("hi @everyone and <@123> <#9>") == "hi @\u200beveryone and <\u200b@123> <\u200b#9>"
    c = content.build(fake_meeting(running_summary="\n".join(f"- point {n} " + "x" * 80 for n in range(400))),
                      {"summary": True, "notes": True, "action_items": True})
    parts = to_discord(c)
    assert len(parts) == 10 and all(len(p) <= 2000 for p in parts) and parts[-1] == f"_{render.CUT_NOTE}_"


# ------------------------------------------------------------------ against stand-in services
def test_discord_share(client, services, apis):
    m = meeting(services, running_summary="- @everyone look")
    pub, t = connect(client, "discord", {"webhook_url": DISCORD, "channel": "notes"})
    assert "abcDEF" not in json.dumps(pub) and t["message"] == "Connected to the webhook “Lumi notes”."
    assert [c.method for c in apis.to("discord.com")] == ["GET"]  # checking posted nothing
    pv, r = share(client, m.id, "discord", include={"notes": True})
    assert r.status_code == 200, r.text
    assert pv["kind"] == "message" and pv["destination"] == "Discord #notes"
    (post,) = [c for c in apis.to("discord.com") if c.method == "POST"]
    sent = json.loads(post.content)
    assert sent["allowed_mentions"] == {"parse": []} and "@\u200beveryone" in sent["content"]
    assert "Offsite planning" in sent["content"] and post.url.params["wait"] == "true"


def test_confluence_page_and_a_second_page_with_the_same_title(client, services, apis):
    m = meeting(services)
    _, t = connect(client, "confluence", {"site": "https://acme.atlassian.net", "email": "me@acme.example", "api_token": "tok",
                                          "space": "team", "parent": "https://acme.atlassian.net/wiki/spaces/TEAM/pages/4242/Notes"})
    assert "Team space" in t["message"]
    pv, r = share(client, m.id, "confluence")
    assert r.status_code == 200, r.text
    assert r.json()["url"] == "https://acme.atlassian.net/wiki/spaces/TEAM/pages/777/Offsite"
    post = [c for c in apis.to("acme.atlassian.net") if c.method == "POST"][-1]
    body = json.loads(post.content)
    assert body["spaceId"] == "65" and body["parentId"] == "4242" and body["title"] == "Offsite planning (Jan 2, 2027)"
    assert body["body"]["representation"] == "storage" and "<h2>Decisions</h2>" in body["body"]["value"]
    assert post.headers["Authorization"].startswith("Basic ")
    apis.confluence_dupe = True
    pv, r = share(client, m.id, "confluence")
    assert r.status_code == 200
    titles = [json.loads(c.content)["title"] for c in apis.to("acme.atlassian.net") if c.method == "POST"]
    assert titles[-1].startswith("Offsite planning (Jan 2, 2027) ") and titles[-1].endswith("UTC")


@pytest.mark.parametrize("provider,values,host,want_url,due", [
    ("asana", {"token": "2/abc", "project": "https://app.asana.com/0/1201/list"}, "app.asana.com",
     "https://app.asana.com/0/1201/55", '"due_on": "2027-01-08"'),
    ("trello", {"api_key": TRELLO_KEY, "token": "tok", "board": "https://trello.com/b/AbCd1234/x", "list": "to do"},
     "api.trello.com", "https://trello.com/c/Xy12ab34", '"due": "2027-01-08"'),
    ("clickup", {"token": "pk_1", "list": "https://app.clickup.com/9/v/li/901234"}, "api.clickup.com",
     "https://app.clickup.com/t/86a1", '"due_date": 1799409600000'),
])
def test_action_items_become_tasks(client, services, apis, provider, values, host, want_url, due):
    m = meeting(services)
    pub, _ = connect(client, provider, values)
    secret = next(f["key"] for f in pub["fields"] if f["secret"])
    assert pub["values"][secret] == "" and pub["secrets_set"][secret] is True and "2/abc" not in json.dumps(pub)
    pv, r = share(client, m.id, provider, item_ids=["a1"])
    assert r.status_code == 200, r.text
    assert pv["kind"] == "tasks" and pv["include"] == {k: k == "action_items" for k in pv["include"]}
    (post,) = [c for c in apis.to(host) if c.method == "POST"]
    body = post.content.decode()
    assert "Send the venue contract" in body and "Offsite planning" in body and "Lisbon" not in body
    assert due in body.replace(" ", "").replace(":", ": ")
    assert r.json()["url"] == want_url
    if provider == "trello":  # the key and token go in a header, never in the address
        assert TRELLO_KEY not in str(post.url) and "oauth_token=\"tok\"" in post.headers["Authorization"]
        assert json.loads(post.content)["idList"] == "l2"
    if provider == "clickup":
        assert post.url.path == "/api/v2/list/901234/task" and post.headers["Authorization"] == "pk_1"


def test_hubspot_note_on_a_record(client, services, apis):
    m = meeting(services, guests=["sam@partner.example"])
    _, t = connect(client, "hubspot", {"token": "pat-na1-x", "record_type": "Deal", "record_id": "42"})
    assert t["message"] == "Connected. Notes go on deal 42."
    pv, r = share(client, m.id, "hubspot")
    assert r.status_code == 200, r.text
    assert pv["kind"] == "crm" and pv["destination"] == "HubSpot deal 42" and any("outside your team" in w for w in pv["warnings"])
    (post,) = [c for c in apis.to("api.hubapi.com") if c.method == "POST"]
    note = json.loads(post.content)
    assert post.url.path == "/crm/v3/objects/notes" and post.headers["Authorization"] == "Bearer pat-na1-x"
    assert "<h2>Decisions</h2>" in note["properties"]["hs_note_body"] and note["properties"]["hs_timestamp"].endswith("Z")
    assert note["associations"] == [{"to": {"id": "42"}, "types": [{"associationCategory": "HUBSPOT_DEFINED", "associationTypeId": 214}]}]


def test_salesforce_activity_with_a_fresh_token_each_time(client, services, apis):
    m = meeting(services)
    pub, t = connect(client, "salesforce", {"domain": "acme.my.salesforce.com", "client_id": "key", "client_secret": "shh",
                                            "record_id": "0065g00000AbCdE"})
    assert "shh" not in json.dumps(pub) and "record 0065g00000AbCdE" in t["message"]
    pv, r = share(client, m.id, "salesforce")
    assert r.status_code == 200, r.text
    token_calls = [c for c in apis.to("acme.my.salesforce.com") if c.url.path == "/services/oauth2/token"]
    assert len(token_calls) == 2 and b"grant_type=client_credentials" in token_calls[-1].content
    post = [c for c in apis.to("acme.my.salesforce.com") if c.url.path.endswith("/sobjects/Task")][-1]
    task = json.loads(post.content)
    assert post.headers["Authorization"] == "Bearer 00Dsession"
    assert task["Subject"] == "Meeting notes: Offsite planning" and task["Status"] == "Completed"
    assert task["ActivityDate"] == "2027-01-02" and task["WhatId"] == "0065g00000AbCdE" and "WhoId" not in task
    assert "Lisbon in March" in task["Description"]
    assert r.json()["url"] == "https://acme.my.salesforce.com/lightning/r/Task/00T5g00000AbCdEFGH/view"


def test_salesforce_contacts_and_leads_are_who_not_what():
    import asyncio
    sent = {}

    def handler(request):
        if request.url.path.endswith("/token"):
            return httpx.Response(200, json={"access_token": "a"})
        sent.update(json.loads(request.content))
        return httpx.Response(201, json={"id": "00T000000000001"})

    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            await PROVIDERS["salesforce"].send(http, {"domain": "acme.my.salesforce.com", "client_id": "k", "client_secret": "s",
                                                      "record_id": "00Q5g00000AbCdE"}, content.build(fake_meeting(), {"summary": True}))
    asyncio.run(go())
    assert sent["WhoId"] == "00Q5g00000AbCdE" and "WhatId" not in sent


def test_webhook_sends_the_previewed_json_signed(client, services, apis):
    m = meeting(services)
    pub, t = connect(client, "webhook", {"url": ZAP, "name": "CRM Zap", "secret": "whsec"})
    assert ZAP not in json.dumps(pub) and "whsec" not in json.dumps(pub) and "made-up" in t["message"]
    (sample,) = apis.to("hooks.zapier.com")
    assert json.loads(sample.content)["event"] == "test" and "Example meeting" in sample.content.decode()
    pv, r = share(client, m.id, "webhook")
    assert r.status_code == 200, r.text
    assert pv["kind"] == "webhook" and pv["destination"] == "Webhook “CRM Zap” (Zapier)"
    assert pv["payload"]["decisions"] == ["Lisbon in March"] and pv["payload"]["notes"] == ""  # only ticked parts
    assert pv["payload"]["transcript"] == [] and pv["payload"]["action_items"][0]["due_date"] == "2027-01-08"
    post = apis.to("hooks.zapier.com")[-1]
    got = json.loads(post.content)
    assert {k: v for k, v in got.items() if k != "sent_at"} == pv["payload"]
    assert post.headers["X-Lumi-Event"] == "meeting.shared"
    want = "sha256=" + hmac.new(b"whsec", post.headers["X-Lumi-Timestamp"].encode() + b"." + post.content, hashlib.sha256).hexdigest()
    assert post.headers["X-Lumi-Signature"] == want


def test_webhook_refused_key_and_nothing_sent_without_setup(client, services, apis):
    m = meeting(services)
    pv = client.post(f"/api/meetings/{m.id}/share/preview", json={"target": "hubspot"}).json()
    assert pv["connected"] is False
    r = client.post(f"/api/meetings/{m.id}/share", json={"target": "hubspot", "preview_id": pv["preview_id"]})
    assert r.status_code == 409 and apis.calls == []
    connect(client, "asana", {"token": "t", "project": "1201234"})
    apis.fail["app.asana.com"] = 401
    pv, r = share(client, m.id, "asana")
    assert r.status_code == 502 and "didn't accept the key" in r.json()["detail"]


def test_delete_all_my_data_forgets_the_new_connections_too(client, services, apis):
    connect(client, "webhook", {"url": ZAP})
    connect(client, "clickup", {"token": "pk_1", "list": "901234"})
    assert client.post("/api/account/delete-all-data").status_code == 204
    assert not any(c["connected"] for c in client.get("/api/sharing/connections").json()["connections"])


def test_items_fixture_has_an_iso_due_date():
    assert render.iso_due(ITEMS[0]) == "2027-01-08"
