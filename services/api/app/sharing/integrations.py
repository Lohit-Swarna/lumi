"""More places a share can go, on the same rules as ``providers.py``: a key the person made themselves,
kept on their computer, used only with that service's own host, and only after a preview they saw.

* Discord: a channel webhook. Message kind, like Slack; nothing in the notes can ping anyone.
* Confluence Cloud: a new page in a space (optionally under a page). Page kind, like Notion.
* Asana, Trello, ClickUp: one task or card per open action item. Tasks kind.
* HubSpot, Salesforce: the notes logged on the CRM (a note, or a completed activity), optionally on one
  record. CRM kind.
* Webhook: the ticked parts as JSON to an address the person pastes, for Zapier, Make, n8n or their own
  code. Signed with HMAC-SHA256 when a signing secret is set.

See docs/integrations/sharing.md for each service's setup steps.
"""
from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import re
import time
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

import httpx

from . import render
from .content import FOOTER, ShareContent
from .providers import Field, Provider, ShareError, TaskProvider, _call

# ------------------------------------------------------------------ helpers
_ATLASSIAN = re.compile(r"[a-z0-9][a-z0-9-]*\.atlassian\.net")


def atlassian_site(value: str) -> str:
    host = (urlparse(value if "://" in value else f"https://{value}").hostname or "").lower()
    if not _ATLASSIAN.fullmatch(host):
        raise ShareError("Lumi works with Atlassian Cloud sites, like yourteam.atlassian.net.")
    return host


def _digits_after(value: str, marker: str) -> str | None:
    """The number after ``marker`` in a link (``/project/123``), or the value itself when it is a bare number."""
    s = (value or "").strip()
    if re.fullmatch(r"\d{4,30}", s):
        return s
    m = re.search(re.escape(marker) + r"(\d{4,30})", urlparse(s).path if "://" in s else s)
    return m.group(1) if m else None


def _meeting_day(c: ShareContent) -> str | None:
    try:
        return datetime.strptime(c.date, "%b %d, %Y").date().isoformat() if c.date else None
    except ValueError:
        return None


# ------------------------------------------------------------------ Discord
DISCORD_HOSTS = {"discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com"}
DISCORD_TEXT_MAX = 1900   # a message takes 2000 characters
DISCORD_MESSAGES_MAX = 10


def discord_escape(text: str) -> str:
    """``@everyone``, ``@here`` and ``<@id>`` said in a meeting stay plain text (``allowed_mentions`` is empty
    too, so even a missed one pings nobody)."""
    text = text.replace("@everyone", "@\u200beveryone").replace("@here", "@\u200bhere")
    return re.sub(r"<([@#&!])", "<\u200b\\1", text)


def to_discord(c: ShareContent) -> list[str]:
    """Discord Markdown, split into messages under Discord's 2000 characters, at most ten."""
    md = render.to_markdown(c).replace("- [ ] ", "- ")
    # Discord draws "#", "##" and "###"; deeper headings become bold lines
    lines = [("**" + ln.lstrip("#").strip() + "**") if ln.startswith("####") else ln for ln in md.splitlines()]
    parts = render._chunks(discord_escape("\n".join(lines)), DISCORD_TEXT_MAX)
    if len(parts) > DISCORD_MESSAGES_MAX:
        parts = parts[:DISCORD_MESSAGES_MAX - 1] + [f"_{render.CUT_NOTE}_"]
    return parts


class Discord(Provider):
    def __init__(self) -> None:
        super().__init__("discord", "Discord", "message", [
            Field("webhook_url", "Webhook address", secret=True, placeholder="https://discord.com/api/webhooks/…",
                  hint="Channel settings > Integrations > Webhooks > New Webhook > Copy Webhook URL."),
            Field("channel", "Channel name", required=False, placeholder="#meeting-notes",
                  hint="Only shown in Lumi, so you know where the notes go."),
        ], help_url="https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks")

    def validate(self, v: dict[str, str]) -> dict[str, str]:
        u = urlparse(v["webhook_url"])
        if (u.scheme != "https" or (u.hostname or "") not in DISCORD_HOSTS or u.username or u.port
                or not re.fullmatch(r"/api(/v\d+)?/webhooks/\d+/[A-Za-z0-9_-]+/?", u.path)):
            raise ShareError("That isn't a Discord webhook address. It starts with https://discord.com/api/webhooks/.")
        return {**v, "webhook_url": f"https://{u.hostname}{u.path.rstrip('/')}"}

    def destination(self, cfg: dict[str, Any]) -> str:
        ch = str(cfg.get("channel") or "").strip()
        return f"Discord {ch if ch.startswith('#') or not ch else '#' + ch}".strip()

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        # Reading a webhook shows its name without posting anything to the channel.
        r = await _call(self, http, "GET", cfg["webhook_url"], "the webhook (it may have been deleted)")
        name = str(r.json().get("name") or "").strip()
        return f"Connected to the webhook “{name}”." if name else "Connected to the webhook."

    async def send(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent) -> dict[str, Any]:
        parts = to_discord(c)
        for n, text in enumerate(parts):
            try:
                await _call(self, http, "POST", cfg["webhook_url"], "the webhook", params={"wait": "true"},
                            json={"content": text, "allowed_mentions": {"parse": []}})
            except ShareError as e:
                if n:
                    e.message += f" {n} of {len(parts)} messages were posted before that."
                raise
        return {"url": None, "message": f"Posted to {self.destination(cfg)}."}


# ------------------------------------------------------------------ Confluence
def confluence_page_id(value: str) -> str | None:
    s = (value or "").strip()
    if not s:
        return None
    m = re.search(r"[?&]pageId=(\d{1,30})", s)
    return m.group(1) if m else _digits_after(s, "/pages/")


class Confluence(Provider):
    def __init__(self) -> None:
        super().__init__("confluence", "Confluence", "page", [
            Field("site", "Confluence site", placeholder="yourteam.atlassian.net"),
            Field("email", "Your Atlassian email", placeholder="you@company.com"),
            Field("api_token", "API token", secret=True, hint="id.atlassian.com > Security > API tokens."),
            Field("space", "Space key", placeholder="TEAM", hint="In the space's address: /wiki/spaces/TEAM/…"),
            Field("parent", "Parent page", required=False, placeholder="https://yourteam.atlassian.net/wiki/spaces/TEAM/pages/123…",
                  hint="Each meeting becomes a page under this one. Empty: at the top of the space."),
        ], help_url="https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/")

    def validate(self, v: dict[str, str]) -> dict[str, str]:
        out = {**v, "site": atlassian_site(v["site"]), "space": v["space"].strip().upper()}
        if not re.fullmatch(r"~?[A-Za-z0-9_]{1,255}", out["space"]):
            raise ShareError("That doesn't look like a space key. It's in the space's address, after /spaces/.")
        if v.get("parent") and not confluence_page_id(v["parent"]):
            raise ShareError("That doesn't look like a Confluence page. Copy the page's link.")
        return out

    def destination(self, cfg: dict[str, Any]) -> str:
        return f"Confluence space {cfg.get('space', '')}"

    def _base(self, cfg: dict[str, Any]) -> str:
        return f"https://{cfg['site']}/wiki"

    def _auth(self, cfg: dict[str, Any]) -> httpx.BasicAuth:
        return httpx.BasicAuth(cfg["email"], cfg["api_token"])

    async def _space_id(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> tuple[str, str]:
        r = await _call(self, http, "GET", f"{self._base(cfg)}/api/v2/spaces", f"space {cfg['space']}",
                        params={"keys": cfg["space"]}, auth=self._auth(cfg), headers={"Accept": "application/json"})
        found = (r.json().get("results") or [])
        if not found:
            raise ShareError(f"Confluence has no space “{cfg['space']}” for this account. Check the space key in Settings > Sharing.", 502)
        return str(found[0]["id"]), str(found[0].get("name") or cfg["space"])

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        _, name = await self._space_id(http, cfg)
        if cfg.get("parent"):
            await _call(self, http, "GET", f"{self._base(cfg)}/api/v2/pages/{confluence_page_id(cfg['parent'])}",
                        "the parent page", auth=self._auth(cfg), headers={"Accept": "application/json"})
            return f"Connected. New notes go under the parent page in {name}."
        return f"Connected. New notes go into {name}."

    async def send(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent) -> dict[str, Any]:
        space_id, _ = await self._space_id(http, cfg)
        # A Confluence space can't hold two pages with the same title, so the date goes into it, and the
        # time too when a page for that meeting is already there.
        base_title = f"{c.title} ({c.date})" if c.date else c.title
        body = {"spaceId": space_id, "status": "current", "title": base_title[:255],
                "body": {"representation": "storage", "value": render.to_html(c)}}
        if cfg.get("parent"):
            body["parentId"] = confluence_page_id(cfg["parent"])
        kw = dict(auth=self._auth(cfg), headers={"Accept": "application/json"})
        url = f"{self._base(cfg)}/api/v2/pages"
        try:
            r = await http.post(url, json=body, timeout=httpx.Timeout(20.0, connect=10.0), **kw)
        except httpx.HTTPError as e:
            raise ShareError("Lumi couldn't reach Confluence. Check the internet connection.", 502) from e
        if r.status_code == 400 and "title" in r.text.lower():
            body["title"] = f"{base_title} {datetime.now(timezone.utc):%H:%M:%S} UTC"[:255]
            r = await _call(self, http, "POST", url, "the space", json=body, **kw)
        elif r.status_code >= 400:
            raise self.fail(r, "the space or the parent page")
        page = r.json()
        links = page.get("_links") or {}
        web = str(links.get("webui") or "")
        base = str(links.get("base") or self._base(cfg))
        return {"url": (base + web) if web.startswith("/") else None, "message": "Saved as a Confluence page."}


# ------------------------------------------------------------------ Asana
def asana_project_gid(value: str) -> str | None:
    s = (value or "").strip()
    if re.fullmatch(r"\d{4,30}", s):
        return s
    path = urlparse(s).path if "://" in s else s
    m = re.search(r"/project/(\d{4,30})", path) or re.match(r"/0/(\d{4,30})", path)
    return m.group(1) if m else None


class Asana(TaskProvider):
    API = "https://app.asana.com/api/1.0"

    def __init__(self) -> None:
        super().__init__("asana", "Asana", "tasks", [
            Field("token", "Personal access token", secret=True, placeholder="2/1234…",
                  hint="app.asana.com/0/my-apps > Create new token."),
            Field("project", "Project", placeholder="https://app.asana.com/1/…/project/1234…/list",
                  hint="The project's link, or its number."),
        ], help_url="https://developers.asana.com/docs/personal-access-token")

    def validate(self, v: dict[str, str]) -> dict[str, str]:
        gid = asana_project_gid(v["project"])
        if not gid:
            raise ShareError("That doesn't look like an Asana project. Copy the project's link.")
        return {**v, "project": gid}

    def destination(self, cfg: dict[str, Any]) -> str:
        return str(cfg.get("project_name") or "Asana project")

    def _headers(self, cfg: dict[str, Any]) -> dict[str, str]:
        return {"Authorization": f"Bearer {cfg['token']}", "Accept": "application/json"}

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        r = await _call(self, http, "GET", f"{self.API}/projects/{cfg['project']}", "the project",
                        params={"opt_fields": "name"}, headers=self._headers(cfg))
        name = str((r.json().get("data") or {}).get("name") or "the project")
        return f"Connected. Action items become tasks in {name}."

    async def create(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent, item: dict[str, str]) -> dict[str, str]:
        data: dict[str, Any] = {"name": render.task_title(item), "notes": render.task_description(item, c),
                                "projects": [cfg["project"]]}
        if render.iso_due(item):
            data["due_on"] = render.iso_due(item)
        r = await _call(self, http, "POST", f"{self.API}/tasks", "the project", params={"opt_fields": "permalink_url"},
                        headers=self._headers(cfg), json={"data": data})
        d = r.json().get("data") or {}
        return {"title": item["text"], "url": d.get("permalink_url") or "", "id": str(d.get("gid") or "")}


# ------------------------------------------------------------------ Trello
def trello_board(value: str) -> str | None:
    s = (value or "").strip()
    if re.fullmatch(r"[A-Za-z0-9]{8}|[0-9a-f]{24}", s):
        return s
    u = urlparse(s if "://" in s else f"https://{s}")
    m = re.match(r"/b/([A-Za-z0-9]{8})(/|$)", u.path)
    return m.group(1) if m and (u.hostname or "") in ("trello.com", "www.trello.com") else None


class Trello(TaskProvider):
    API = "https://api.trello.com/1"

    def __init__(self) -> None:
        super().__init__("trello", "Trello", "tasks", [
            Field("api_key", "API key", placeholder="32 letters and numbers",
                  hint="trello.com/power-ups/admin > New > your Power-Up > API key."),
            Field("token", "Token", secret=True, hint="The Token link next to the API key > Allow."),
            Field("board", "Board", placeholder="https://trello.com/b/AbCd1234/…", hint="The board's link."),
            Field("list", "List name", required=False, placeholder="To Do", hint="Empty: the board's first list."),
        ], help_url="https://developer.atlassian.com/cloud/trello/guides/rest-api/api-introduction/")

    def validate(self, v: dict[str, str]) -> dict[str, str]:
        board = trello_board(v["board"])
        if not board:
            raise ShareError("That doesn't look like a Trello board. Copy the board's link, like https://trello.com/b/AbCd1234/name.")
        if not re.fullmatch(r"[0-9a-fA-F]{32}", v["api_key"]):
            raise ShareError("A Trello API key is 32 letters and numbers.")
        return {**v, "board": board}

    def destination(self, cfg: dict[str, Any]) -> str:
        return f"Trello list {cfg['list']}" if cfg.get("list") else "Trello board"

    def _headers(self, cfg: dict[str, Any]) -> dict[str, str]:
        # the key and token go in a header, not the address, so they never show up in a log
        return {"Authorization": f'OAuth oauth_consumer_key="{cfg["api_key"]}", oauth_token="{cfg["token"]}"',
                "Accept": "application/json"}

    async def _list(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> tuple[str, str]:
        r = await _call(self, http, "GET", f"{self.API}/boards/{cfg['board']}/lists", "the board",
                        params={"filter": "open", "fields": "name"}, headers=self._headers(cfg))
        lists = [x for x in r.json() or [] if isinstance(x, dict)]
        want = str(cfg.get("list") or "").strip().lower()
        for x in lists:
            if not want or str(x.get("name", "")).strip().lower() == want:
                return str(x["id"]), str(x.get("name") or "")
        if not lists:
            raise ShareError("That Trello board has no open lists.", 502)
        raise ShareError(f"The board has no list “{cfg.get('list')}”. Check the list name in Settings > Sharing.", 502)

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        _, name = await self._list(http, cfg)
        return f"Connected. Action items become cards in {name}."

    async def send(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent) -> dict[str, Any]:
        list_id, _ = await self._list(http, cfg)
        return await super().send(http, {**cfg, "_list_id": list_id}, c)

    async def create(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent, item: dict[str, str]) -> dict[str, str]:
        body: dict[str, Any] = {"idList": cfg["_list_id"], "name": render.task_title(item),
                                "desc": render.task_description(item, c), "pos": "bottom"}
        if render.iso_due(item):
            body["due"] = render.iso_due(item)
        r = await _call(self, http, "POST", f"{self.API}/cards", "the list", headers=self._headers(cfg), json=body)
        d = r.json()
        return {"title": item["text"], "url": d.get("shortUrl") or d.get("url") or "", "id": str(d.get("id") or "")}


# ------------------------------------------------------------------ ClickUp
class ClickUp(TaskProvider):
    API = "https://api.clickup.com/api/v2"

    def __init__(self) -> None:
        super().__init__("clickup", "ClickUp", "tasks", [
            Field("token", "Personal API token", secret=True, placeholder="pk_…",
                  hint="ClickUp avatar > Settings > Apps > API Token."),
            Field("list", "List", placeholder="https://app.clickup.com/…/v/li/901…",
                  hint="The list's link, or its ID from the list's menu > Copy link."),
        ], help_url="https://developer.clickup.com/docs/authentication")

    def validate(self, v: dict[str, str]) -> dict[str, str]:
        lid = _digits_after(v["list"], "/li/")
        if not lid:
            raise ShareError("That doesn't look like a ClickUp list. Copy the list's link.")
        return {**v, "list": lid}

    def destination(self, cfg: dict[str, Any]) -> str:
        return "ClickUp list"

    def _headers(self, cfg: dict[str, Any]) -> dict[str, str]:
        return {"Authorization": cfg["token"], "Accept": "application/json"}

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        r = await _call(self, http, "GET", f"{self.API}/list/{cfg['list']}", "the list", headers=self._headers(cfg))
        name = str(r.json().get("name") or "the list")
        return f"Connected. Action items become tasks in {name}."

    async def create(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent, item: dict[str, str]) -> dict[str, str]:
        body: dict[str, Any] = {"name": render.task_title(item), "description": render.task_description(item, c)}
        due = render.iso_due(item)
        if due:
            body["due_date"] = int(datetime.fromisoformat(due).replace(hour=12, tzinfo=timezone.utc).timestamp() * 1000)
            body["due_date_time"] = False
        r = await _call(self, http, "POST", f"{self.API}/list/{cfg['list']}/task", "the list",
                        headers=self._headers(cfg), json=body)
        d = r.json()
        return {"title": item["text"], "url": d.get("url") or "", "id": str(d.get("id") or "")}


# ------------------------------------------------------------------ HubSpot
# Note-to-record association types HubSpot defines (crm/v4 associations).
HUBSPOT_RECORDS = {"contact": ("contacts", 202), "company": ("companies", 190), "deal": ("deals", 214)}
HUBSPOT_NOTE_MAX = 60_000


class HubSpot(Provider):
    API = "https://api.hubapi.com"

    def __init__(self) -> None:
        super().__init__("hubspot", "HubSpot", "crm", [
            Field("token", "Private app access token", secret=True, placeholder="pat-…",
                  hint="Settings > Integrations > Private Apps > Create. Scopes: read and write for contacts, companies and deals."),
            Field("record_type", "Attach notes to", required=False, placeholder="contact, company or deal",
                  hint="Optional. With a record ID, every note lands on that record's timeline."),
            Field("record_id", "Record ID", required=False, placeholder="1234567",
                  hint="The number at the end of the record's address in HubSpot."),
        ], help_url="https://developers.hubspot.com/docs/guides/apps/private-apps/overview")

    def validate(self, v: dict[str, str]) -> dict[str, str]:
        rtype = v.get("record_type", "").strip().lower()
        rid = v.get("record_id", "").strip()
        if rid and not rtype:
            raise ShareError("Say which kind of record the ID is: contact, company or deal.")
        if rtype and rtype not in HUBSPOT_RECORDS:
            raise ShareError("HubSpot notes can be attached to a contact, a company or a deal.")
        if rtype and not re.fullmatch(r"\d{1,20}", rid):
            raise ShareError("A HubSpot record ID is a number, from the end of the record's address.")
        return {**v, "record_type": rtype, "record_id": rid}

    def destination(self, cfg: dict[str, Any]) -> str:
        if cfg.get("record_type"):
            return f"HubSpot {cfg['record_type']} {cfg['record_id']}"
        return "HubSpot notes"

    def _headers(self, cfg: dict[str, Any]) -> dict[str, str]:
        return {"Authorization": f"Bearer {cfg['token']}", "Accept": "application/json"}

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        if cfg.get("record_type"):
            obj, _ = HUBSPOT_RECORDS[cfg["record_type"]]
            await _call(self, http, "GET", f"{self.API}/crm/v3/objects/{obj}/{cfg['record_id']}",
                        f"{cfg['record_type']} {cfg['record_id']}", headers=self._headers(cfg))
            return f"Connected. Notes go on {cfg['record_type']} {cfg['record_id']}."
        await _call(self, http, "GET", f"{self.API}/crm/v3/objects/contacts", "your contacts",
                    params={"limit": "1"}, headers=self._headers(cfg))
        return "Connected. Each share is logged as a note in HubSpot."

    async def send(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent) -> dict[str, Any]:
        body_html = render.to_html(c)
        if len(body_html) > HUBSPOT_NOTE_MAX:
            body_html = body_html[:HUBSPOT_NOTE_MAX] + f"<p><em>{render.CUT_NOTE}</em></p>"
        note: dict[str, Any] = {"properties": {
            "hs_timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"), "hs_note_body": body_html}}
        if cfg.get("record_type"):
            _, assoc = HUBSPOT_RECORDS[cfg["record_type"]]
            note["associations"] = [{"to": {"id": cfg["record_id"]}, "types": [
                {"associationCategory": "HUBSPOT_DEFINED", "associationTypeId": assoc}]}]
        await _call(self, http, "POST", f"{self.API}/crm/v3/objects/notes", "the record",
                    headers=self._headers(cfg), json=note)
        return {"url": None, "message": f"Logged as a note in {self.destination(cfg)}."}


# ------------------------------------------------------------------ Salesforce
SALESFORCE_API = "v62.0"
SALESFORCE_TEXT_MAX = 32_000   # Task.Description
_SF_HOST = re.compile(r"[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)*\.my\.salesforce\.com")
_SF_ID = re.compile(r"[A-Za-z0-9]{15}([A-Za-z0-9]{3})?")


def salesforce_host(value: str) -> str:
    host = (urlparse(value if "://" in value else f"https://{value}").hostname or "").lower()
    if not _SF_HOST.fullmatch(host):
        raise ShareError("Use your My Domain address, like yourcompany.my.salesforce.com (Setup > My Domain).")
    return host


class Salesforce(Provider):
    def __init__(self) -> None:
        super().__init__("salesforce", "Salesforce", "crm", [
            Field("domain", "My Domain", placeholder="yourcompany.my.salesforce.com", hint="Setup > My Domain."),
            Field("client_id", "Consumer key", hint="From an External Client App with the Client Credentials Flow on."),
            Field("client_secret", "Consumer secret", secret=True),
            Field("record_id", "Related record ID", required=False, placeholder="001… or 006…",
                  hint="Optional. An account, opportunity, contact or lead; every meeting is logged on it."),
        ], help_url="https://help.salesforce.com/s/articleView?id=xcloud.configure_client_credentials_flow_for_external_client_apps.htm")

    def validate(self, v: dict[str, str]) -> dict[str, str]:
        rid = v.get("record_id", "").strip()
        if rid and not _SF_ID.fullmatch(rid):
            raise ShareError("A Salesforce record ID is 15 or 18 letters and numbers, from the record's address.")
        return {**v, "domain": salesforce_host(v["domain"]), "record_id": rid}

    def destination(self, cfg: dict[str, Any]) -> str:
        return f"Salesforce record {cfg['record_id']}" if cfg.get("record_id") else "Salesforce activities"

    async def _token(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        # Client credentials: the app runs as the user the admin picked for it; tokens are short-lived and
        # never saved, a new one is asked for each share.
        r = await _call(self, http, "POST", f"https://{cfg['domain']}/services/oauth2/token", "the app",
                        data={"grant_type": "client_credentials", "client_id": cfg["client_id"],
                              "client_secret": cfg["client_secret"]})
        tok = str(r.json().get("access_token") or "")
        if not tok:
            raise ShareError("Salesforce didn't give Lumi access. Check the consumer key and secret.", 502)
        return tok

    def _data(self, cfg: dict[str, Any]) -> str:
        return f"https://{cfg['domain']}/services/data/{SALESFORCE_API}"

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        tok = await self._token(http, cfg)
        h = {"Authorization": f"Bearer {tok}"}
        if cfg.get("record_id"):
            await _call(self, http, "GET", f"{self._data(cfg)}/ui-api/record-ui/{cfg['record_id']}", "the related record", headers=h)
            return f"Connected. Each share is logged on record {cfg['record_id']}."
        await _call(self, http, "GET", f"{self._data(cfg)}/sobjects/Task/describe", "activities", headers=h)
        return "Connected. Each share is logged as a completed activity."

    async def send(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent) -> dict[str, Any]:
        tok = await self._token(http, cfg)
        text = render.to_markdown(c)
        if len(text) > SALESFORCE_TEXT_MAX:
            text = text[:SALESFORCE_TEXT_MAX - 40] + f"\n\n{render.CUT_NOTE}"
        task: dict[str, Any] = {"Subject": f"Meeting notes: {c.title}"[:255], "Description": text, "Status": "Completed"}
        day = _meeting_day(c)
        if day:
            task["ActivityDate"] = day
        rid = cfg.get("record_id") or ""
        if rid:
            # contacts (003) and leads (00Q) are "who"; accounts, opportunities and the rest are "what"
            task["WhoId" if rid[:3] in ("003", "00Q") else "WhatId"] = rid
        r = await _call(self, http, "POST", f"{self._data(cfg)}/sobjects/Task", "the related record",
                        headers={"Authorization": f"Bearer {tok}"}, json=task)
        tid = str(r.json().get("id") or "")
        url = f"https://{cfg['domain']}/lightning/r/Task/{tid}/view" if _SF_ID.fullmatch(tid) else None
        return {"url": url, "message": f"Logged as an activity in {self.destination(cfg)}."}


# ------------------------------------------------------------------ Webhook (Zapier, Make, n8n, your code)
WEBHOOK_EVENT = "meeting.shared"
WEBHOOK_TEST_EVENT = "test"
_BLOCKED_SUFFIXES = (".local", ".localhost", ".internal", ".lan", ".home.arpa", ".intranet", ".corp")


def webhook_host_ok(host: str) -> bool:
    """A public host: not this computer, not a private network (so a team server can't be pointed at
    its own network), not an address made only of numbers in a private range."""
    h = (host or "").lower().rstrip(".")
    if not h or h == "localhost" or h.endswith(_BLOCKED_SUFFIXES) or "." not in h.strip("[]"):
        return False
    try:
        ip = ipaddress.ip_address(h.strip("[]"))
    except ValueError:
        return True
    return ip.is_global


def webhook_app(host: str) -> str:
    h = host.lower()
    if h == "zapier.com" or h.endswith(".zapier.com"):
        return "Zapier"
    if h.endswith((".make.com", ".integromat.com")):
        return "Make"
    if "n8n" in h:
        return "n8n"
    return h


def webhook_payload(c: ShareContent, md: str) -> dict[str, Any]:
    """The JSON a webhook gets: only the ticked parts (empty lists for the rest), plus the same notes
    as Markdown for apps that want one field. ``sent_at`` is added when it is sent."""
    return {
        "event": WEBHOOK_EVENT, "version": 1, "source": "Lumi",
        "meeting": {"title": c.title, "date": c.date, "day": _meeting_day(c)},
        "summary": c.overview, "key_points": c.key_points, "decisions": c.decisions,
        "action_items": [{"text": i["text"], "owner": i.get("owner", ""), "due": i.get("due", ""),
                          "due_date": render.iso_due(i)} for i in c.action_items],
        "open_questions": c.questions, "notes": c.notes,
        "docs": [{"title": t, "markdown": b} for t, b in c.docs],
        "transcript": [{"speaker": s, "text": t} for s, t in c.transcript],
        "markdown": md, "footer": FOOTER,
    }


SAMPLE = ShareContent(
    title="Example meeting (a test from Lumi)", date="Jan 1, 2027", overview="This is example text, not a real meeting.",
    key_points=["Example key point"], decisions=["Example decision"],
    action_items=[{"id": "x", "text": "Example action item", "owner": "Alex", "due": "2027-01-08"}],
    questions=["Example open question"])


def sign(secret: str, timestamp: str, body: bytes) -> str:
    return "sha256=" + hmac.new(secret.encode(), timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()


class Webhook(Provider):
    def __init__(self) -> None:
        super().__init__("webhook", "Webhook", "webhook", [
            Field("url", "Webhook address", secret=True, placeholder="https://hooks.zapier.com/hooks/catch/…",
                  hint="From Zapier (Webhooks by Zapier > Catch Hook), Make (Webhooks > Custom webhook), n8n or your own server."),
            Field("name", "Name", required=False, placeholder="CRM Zap", hint="Only shown in Lumi."),
            Field("secret", "Signing secret", secret=True, required=False,
                  hint="Optional. Lumi signs each request with it (X-Lumi-Signature), so your code can check it came from Lumi."),
        ], help_url="https://help.zapier.com/hc/en-us/articles/8496288690317-Trigger-Zaps-from-webhooks")

    def validate(self, v: dict[str, str]) -> dict[str, str]:
        u = urlparse(v["url"])
        if u.scheme != "https" or u.username or u.password or not u.hostname:
            raise ShareError("The webhook address has to start with https://.")
        if not webhook_host_ok(u.hostname):
            raise ShareError("Lumi only sends webhooks to public addresses, not to this computer or a private network.")
        return v

    def destination(self, cfg: dict[str, Any]) -> str:
        name = str(cfg.get("name") or "").strip()
        app = webhook_app(urlparse(str(cfg.get("url") or "")).hostname or "")
        return f"Webhook “{name}” ({app})" if name else f"Webhook ({app})"

    def preview_extra(self, c: ShareContent, md: str) -> dict[str, Any]:
        return {"payload": webhook_payload(c, md)}

    async def _post(self, http: httpx.AsyncClient, cfg: dict[str, Any], payload: dict[str, Any]) -> httpx.Response:
        self.validate(dict(cfg))  # the file could have been edited by hand
        body = json.dumps({**payload, "sent_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")},
                          ensure_ascii=False).encode()
        ts = str(int(time.time()))
        headers = {"Content-Type": "application/json", "X-Lumi-Event": payload["event"], "X-Lumi-Timestamp": ts}
        if cfg.get("secret"):
            headers["X-Lumi-Signature"] = sign(cfg["secret"], ts, body)
        return await _call(self, http, "POST", cfg["url"], "the webhook address", content=body, headers=headers)

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        # A sample with made-up notes, so Zapier or Make can learn the fields. No meeting is sent.
        sample = {**webhook_payload(SAMPLE, render.to_markdown(SAMPLE)), "event": WEBHOOK_TEST_EVENT}
        await self._post(http, cfg, sample)
        return "Sent a sample with made-up notes, so your app can learn the fields. No meeting was sent."

    async def send(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent) -> dict[str, Any]:
        await self._post(http, cfg, webhook_payload(c, render.to_markdown(c)))
        return {"url": None, "message": f"Sent to {self.destination(cfg)}."}


MORE: list[Provider] = [Discord(), Confluence(), Asana(), Trello(), ClickUp(), HubSpot(), Salesforce(), Webhook()]
