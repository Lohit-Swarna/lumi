"""The places a share can go, each through its official API with a key the person made themselves.

* Slack: an incoming webhook for one channel (``https://hooks.slack.com/services/…``).
* Notion: an internal integration's secret and the page the notes go under.
* Linear, Jira Cloud, GitHub Issues, Todoist: one task per open action item.
* More in ``integrations.py``: Discord, Confluence, Asana, Trello, ClickUp, HubSpot, Salesforce, webhooks.

Credentials only ever go to the provider's own host: Slack webhooks must be on ``hooks.slack.com`` and
Jira sites on ``*.atlassian.net``, so a pasted address can't send notes or keys anywhere else.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlparse

import httpx

from . import render
from .content import ShareContent

NOTION_VERSION = "2025-09-03"
TIMEOUT = httpx.Timeout(20.0, connect=10.0)


class ShareError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


@dataclass(frozen=True)
class Field:
    key: str
    label: str
    secret: bool = False
    required: bool = True
    placeholder: str = ""
    hint: str = ""

    def public(self) -> dict[str, Any]:
        return {"key": self.key, "label": self.label, "secret": self.secret, "required": self.required,
                "placeholder": self.placeholder, "hint": self.hint}


@dataclass
class Provider:
    id: str
    label: str
    kind: str  # "message" | "page" | "tasks" | "crm" | "webhook"
    fields: list[Field] = field(default_factory=list)
    help_url: str = ""

    # ---------------------------------------------------------------- config
    def clean(self, values: dict[str, Any], old: dict[str, Any] | None = None) -> dict[str, str]:
        """Validated values; an empty secret keeps the one already saved."""
        out: dict[str, str] = {}
        for f in self.fields:
            v = str(values.get(f.key) or "").strip()
            if not v and f.secret and old and old.get(f.key):
                v = str(old[f.key])
            if f.required and not v:
                raise ShareError(f"{f.label} is needed.")
            if len(v) > 2000:
                raise ShareError(f"{f.label} is too long.")
            out[f.key] = v
        return self.validate(out)

    def validate(self, v: dict[str, str]) -> dict[str, str]:
        return v

    def destination(self, cfg: dict[str, Any]) -> str:
        return self.label

    def public(self, cfg: dict[str, Any] | None) -> dict[str, Any]:
        values = {f.key: ("" if f.secret else str((cfg or {}).get(f.key) or "")) for f in self.fields}
        secrets = {f.key: bool((cfg or {}).get(f.key)) for f in self.fields if f.secret}
        return {"id": self.id, "label": self.label, "kind": self.kind, "help_url": self.help_url,
                "fields": [f.public() for f in self.fields], "connected": cfg is not None,
                "values": values, "secrets_set": secrets,
                "destination": self.destination(cfg) if cfg else "",
                "connected_at": (cfg or {}).get("connected_at")}

    def preview_extra(self, c: ShareContent, md: str) -> dict[str, Any]:
        """Anything the preview shows besides the Markdown (a webhook's JSON, for example)."""
        return {}

    # ---------------------------------------------------------------- network
    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        raise NotImplementedError

    async def send(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent) -> dict[str, Any]:
        raise NotImplementedError

    def fail(self, r: httpx.Response, what: str = "") -> ShareError:
        if r.status_code in (401, 403):
            return ShareError(f"{self.label} didn't accept the key. Check it in Settings > Sharing.", 502)
        if r.status_code == 404:
            return ShareError(f"{self.label} couldn't find {what or 'where the notes should go'}. Check it in Settings > Sharing.", 502)
        if r.status_code == 429:
            return ShareError(f"{self.label} asked Lumi to slow down. Try again in a minute.", 502)
        if r.status_code >= 500:
            return ShareError(f"{self.label} isn't answering right now. Try again later.", 502)
        return ShareError(f"{self.label} turned the request down ({r.status_code}).", 502)


async def _call(p: Provider, http: httpx.AsyncClient, method: str, url: str, what: str = "", **kw: Any) -> httpx.Response:
    try:
        r = await http.request(method, url, timeout=TIMEOUT, **kw)
    except httpx.HTTPError as e:
        raise ShareError(f"Lumi couldn't reach {p.label}. Check the internet connection.", 502) from e
    if r.status_code >= 400:
        raise p.fail(r, what)
    return r


# ------------------------------------------------------------------ Slack
class Slack(Provider):
    def __init__(self) -> None:
        super().__init__("slack", "Slack", "message", [
            Field("webhook_url", "Webhook address", secret=True, placeholder="https://hooks.slack.com/services/…",
                  hint="From your Slack app's Incoming Webhooks page. It posts to one channel."),
            Field("channel", "Channel name", required=False, placeholder="#team-notes",
                  hint="Only shown in Lumi, so you know where the notes go."),
        ], help_url="https://api.slack.com/messaging/webhooks")

    def validate(self, v: dict[str, str]) -> dict[str, str]:
        u = urlparse(v["webhook_url"])
        if u.scheme != "https" or u.hostname != "hooks.slack.com" or not u.path.startswith("/services/"):
            raise ShareError("That isn't a Slack webhook address. It starts with https://hooks.slack.com/services/.")
        return v

    def destination(self, cfg: dict[str, Any]) -> str:
        ch = str(cfg.get("channel") or "").strip()
        return f"Slack {ch if ch.startswith('#') or not ch else '#' + ch}".strip()

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        # A webhook can't be read without posting, and a test post would reach the channel. Only the
        # address is checked here; the first share shows whether Slack takes it.
        self.validate(dict(cfg))
        return "The webhook address looks right. Slack confirms it on the first share."

    async def send(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent) -> dict[str, Any]:
        r = await _call(self, http, "POST", cfg["webhook_url"], "the channel", json=render.to_slack(c))
        if r.text.strip() not in ("ok", ""):
            raise ShareError(f"Slack turned the message down ({r.text.strip()[:60]}).", 502)
        return {"url": None, "message": f"Posted to {self.destination(cfg)}."}


# ------------------------------------------------------------------ Notion
_NOTION_ID = re.compile(r"(?<![0-9a-fA-F])([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
                        r"|[0-9a-fA-F]{32})(?![0-9a-fA-F])")


def notion_page_id(value: str) -> str | None:
    """The page id from a Notion page link (``…/Meeting-notes-<32 hex>``) or a bare id, dashed or not."""
    s = (value or "").strip()
    path = urlparse(s).path if "://" in s else s.split("?", 1)[0]
    found = _NOTION_ID.findall(path)
    if not found:
        return None
    raw = found[-1].replace("-", "").lower()
    return f"{raw[:8]}-{raw[8:12]}-{raw[12:16]}-{raw[16:20]}-{raw[20:]}"


class Notion(Provider):
    API = "https://api.notion.com/v1"

    def __init__(self) -> None:
        super().__init__("notion", "Notion", "page", [
            Field("token", "Integration secret", secret=True, placeholder="ntn_…",
                  hint="From notion.so/profile/integrations. Then share the page below with the integration."),
            Field("parent", "Page for meeting notes", placeholder="https://www.notion.so/Meeting-notes-…",
                  hint="Each meeting becomes a page inside this one."),
        ], help_url="https://developers.notion.com/docs/create-a-notion-integration")

    def validate(self, v: dict[str, str]) -> dict[str, str]:
        if not notion_page_id(v["parent"]):
            raise ShareError("That doesn't look like a Notion page link. Copy it from the page's Share menu.")
        return v

    def _headers(self, cfg: dict[str, Any]) -> dict[str, str]:
        return {"Authorization": f"Bearer {cfg['token']}", "Notion-Version": NOTION_VERSION}

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        pid = notion_page_id(cfg["parent"])
        r = await _call(self, http, "GET", f"{self.API}/pages/{pid}", "the page (share it with the integration)",
                        headers=self._headers(cfg))
        title = _notion_title(r.json())
        return f"Connected. New notes go under “{title}”." if title else "Connected to the page."

    async def send(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent) -> dict[str, Any]:
        pid = notion_page_id(cfg["parent"])
        blocks = render.to_notion_blocks(c)
        body = {"parent": {"type": "page_id", "page_id": pid},
                "properties": {"title": {"title": [{"type": "text", "text": {"content": c.title[:2000]}}]}},
                "children": blocks[:100]}
        r = await _call(self, http, "POST", f"{self.API}/pages", "the page (share it with the integration)",
                        headers=self._headers(cfg), json=body)
        page = r.json()
        for i in range(100, len(blocks), 100):
            await _call(self, http, "PATCH", f"{self.API}/blocks/{page['id']}/children", "the new page",
                        headers=self._headers(cfg), json={"children": blocks[i:i + 100]})
        return {"url": page.get("url"), "message": "Saved as a Notion page."}


def _notion_title(page: dict[str, Any]) -> str:
    for prop in (page.get("properties") or {}).values():
        if isinstance(prop, dict) and prop.get("type") == "title":
            return "".join(t.get("plain_text", "") for t in prop.get("title") or [])
    return ""


# ------------------------------------------------------------------ task tools
class TaskProvider(Provider):
    async def send(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent) -> dict[str, Any]:
        if not c.action_items:
            raise ShareError("There are no open action items to send.")
        links: list[dict[str, str]] = []
        for item in c.action_items:
            try:
                links.append(await self.create(http, cfg, c, item))
            except ShareError as e:
                if links:  # some were made: say which, so nothing is sent twice
                    e.message += f" {len(links)} of {len(c.action_items)} were added before that."
                raise
        n = len(links)
        return {"url": links[0]["url"] if n == 1 else None, "links": links,
                "message": f"Added {n} task{'' if n == 1 else 's'} to {self.destination(cfg)}."}

    async def create(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent, item: dict[str, str]) -> dict[str, str]:
        raise NotImplementedError


class Linear(TaskProvider):
    API = "https://api.linear.app/graphql"

    def __init__(self) -> None:
        super().__init__("linear", "Linear", "tasks", [
            Field("api_key", "Personal API key", secret=True, placeholder="lin_api_…",
                  hint="Linear > Settings > Security & access > Personal API keys."),
            Field("team", "Team key", placeholder="ENG", hint="The letters before issue numbers, like ENG in ENG-12."),
        ], help_url="https://linear.app/developers/graphql")

    def destination(self, cfg: dict[str, Any]) -> str:
        return f"Linear team {cfg.get('team', '').upper()}"

    async def _gql(self, http: httpx.AsyncClient, cfg: dict[str, Any], query: str, variables: dict[str, Any]) -> dict[str, Any]:
        r = await _call(self, http, "POST", self.API, headers={"Authorization": cfg["api_key"]},
                        json={"query": query, "variables": variables})
        data = r.json()
        if data.get("errors"):
            msg = str((data["errors"][0] or {}).get("message") or "")
            if "auth" in msg.lower():
                raise ShareError("Linear didn't accept the key. Check it in Settings > Sharing.", 502)
            raise ShareError(f"Linear turned the request down ({msg[:80]}).", 502)
        return data.get("data") or {}

    async def _team_id(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> tuple[str, str]:
        data = await self._gql(http, cfg, "query { teams(first: 100) { nodes { id key name } } }", {})
        want = str(cfg.get("team") or "").strip().lower()
        for t in (data.get("teams") or {}).get("nodes") or []:
            if want in (str(t.get("key", "")).lower(), str(t.get("name", "")).lower()):
                return t["id"], t.get("name") or t.get("key")
        raise ShareError(f"Linear has no team “{cfg.get('team')}” for this key. Check the team key in Settings > Sharing.", 502)

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        _, name = await self._team_id(http, cfg)
        return f"Connected. Action items become issues in {name}."

    async def send(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent) -> dict[str, Any]:
        team_id, _ = await self._team_id(http, cfg)
        return await super().send(http, {**cfg, "_team_id": team_id}, c)

    async def create(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent, item: dict[str, str]) -> dict[str, str]:
        inp: dict[str, Any] = {"teamId": cfg["_team_id"], "title": render.task_title(item),
                               "description": render.task_description(item, c)}
        if render.iso_due(item):
            inp["dueDate"] = render.iso_due(item)
        data = await self._gql(http, cfg, "mutation($input: IssueCreateInput!) { issueCreate(input: $input) "
                                          "{ success issue { identifier url } } }", {"input": inp})
        issue = ((data.get("issueCreate") or {}).get("issue")) or {}
        return {"title": item["text"], "url": issue.get("url") or "", "id": issue.get("identifier") or ""}


class Jira(TaskProvider):
    def __init__(self) -> None:
        super().__init__("jira", "Jira", "tasks", [
            Field("site", "Jira site", placeholder="yourteam.atlassian.net"),
            Field("email", "Your Atlassian email", placeholder="you@company.com"),
            Field("api_token", "API token", secret=True, hint="id.atlassian.com > Security > API tokens."),
            Field("project", "Project key", placeholder="OPS"),
            Field("issue_type", "Issue type", required=False, placeholder="Task"),
        ], help_url="https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/")

    def validate(self, v: dict[str, str]) -> dict[str, str]:
        host = urlparse(v["site"] if "://" in v["site"] else f"https://{v['site']}").hostname or ""
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]*\.atlassian\.net", host.lower()):
            raise ShareError("Lumi works with Jira Cloud sites, like yourteam.atlassian.net.")
        return {**v, "site": host.lower(), "project": v["project"].upper(), "issue_type": v.get("issue_type") or "Task"}

    def destination(self, cfg: dict[str, Any]) -> str:
        return f"Jira project {cfg.get('project', '')}"

    def _base(self, cfg: dict[str, Any]) -> str:
        return f"https://{cfg['site']}"

    def _auth(self, cfg: dict[str, Any]) -> httpx.BasicAuth:
        return httpx.BasicAuth(cfg["email"], cfg["api_token"])

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        await _call(self, http, "GET", f"{self._base(cfg)}/rest/api/3/project/{cfg['project']}", f"project {cfg['project']}",
                    auth=self._auth(cfg), headers={"Accept": "application/json"})
        return f"Connected. Action items become {cfg.get('issue_type') or 'Task'} issues in {cfg['project']}."

    async def create(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent, item: dict[str, str]) -> dict[str, str]:
        desc = render.task_description(item, c)
        adf = {"type": "doc", "version": 1, "content": [
            {"type": "paragraph", "content": [{"type": "text", "text": line}]} for line in desc.split("\n") if line]}
        fields: dict[str, Any] = {"project": {"key": cfg["project"]}, "summary": render.task_title(item),
                                  "issuetype": {"name": cfg.get("issue_type") or "Task"}, "description": adf}
        if render.iso_due(item):
            fields["duedate"] = render.iso_due(item)
        r = await _call(self, http, "POST", f"{self._base(cfg)}/rest/api/3/issue", f"project {cfg['project']}",
                        auth=self._auth(cfg), headers={"Accept": "application/json"}, json={"fields": fields})
        key = r.json().get("key", "")
        return {"title": item["text"], "url": f"{self._base(cfg)}/browse/{key}" if key else "", "id": key}


class GitHubIssues(TaskProvider):
    API = "https://api.github.com"

    def __init__(self) -> None:
        super().__init__("github", "GitHub Issues", "tasks", [
            Field("token", "Access token", secret=True, placeholder="github_pat_…",
                  hint="A fine-grained token for this one repository with Issues: read and write."),
            Field("repo", "Repository", placeholder="owner/name"),
        ], help_url="https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens")

    def validate(self, v: dict[str, str]) -> dict[str, str]:
        repo = v["repo"].removeprefix("https://github.com/").strip("/")
        if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
            raise ShareError("Write the repository as owner/name.")
        return {**v, "repo": repo}

    def destination(self, cfg: dict[str, Any]) -> str:
        return f"GitHub {cfg.get('repo', '')}"

    def _headers(self, cfg: dict[str, Any]) -> dict[str, str]:
        return {"Authorization": f"Bearer {cfg['token']}", "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28"}

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        r = await _call(self, http, "GET", f"{self.API}/repos/{cfg['repo']}", cfg["repo"], headers=self._headers(cfg))
        if r.json().get("has_issues") is False:
            raise ShareError(f"Issues are turned off in {cfg['repo']}.", 502)
        return f"Connected. Action items become issues in {cfg['repo']}."

    async def create(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent, item: dict[str, str]) -> dict[str, str]:
        r = await _call(self, http, "POST", f"{self.API}/repos/{cfg['repo']}/issues", cfg["repo"], headers=self._headers(cfg),
                        json={"title": render.task_title(item), "body": render.task_description(item, c)})
        d = r.json()
        return {"title": item["text"], "url": d.get("html_url", ""), "id": f"#{d.get('number', '')}"}


class Todoist(TaskProvider):
    API = "https://api.todoist.com/api/v1"

    def __init__(self) -> None:
        super().__init__("todoist", "Todoist", "tasks", [
            Field("token", "API token", secret=True, hint="Todoist > Settings > Integrations > Developer."),
            Field("project_id", "Project ID", required=False, placeholder="Inbox when empty"),
        ], help_url="https://developer.todoist.com/api/v1/")

    def destination(self, cfg: dict[str, Any]) -> str:
        return "Todoist" + (" project" if cfg.get("project_id") else " Inbox")

    def _headers(self, cfg: dict[str, Any]) -> dict[str, str]:
        return {"Authorization": f"Bearer {cfg['token']}"}

    async def check(self, http: httpx.AsyncClient, cfg: dict[str, Any]) -> str:
        r = await _call(self, http, "GET", f"{self.API}/projects", "your projects", headers=self._headers(cfg))
        data = r.json()
        projects = data.get("results", data) if isinstance(data, dict) else data
        if cfg.get("project_id"):
            match = [p for p in projects or [] if str(p.get("id")) == str(cfg["project_id"])]
            if not match:
                raise ShareError("Todoist has no project with that ID for this token.", 502)
            return f"Connected. Action items go to {match[0].get('name', 'the project')}."
        return "Connected. Action items go to your Inbox."

    async def create(self, http: httpx.AsyncClient, cfg: dict[str, Any], c: ShareContent, item: dict[str, str]) -> dict[str, str]:
        body: dict[str, Any] = {"content": render.task_title(item), "description": render.task_description(item, c)}
        if cfg.get("project_id"):
            body["project_id"] = cfg["project_id"]
        if render.iso_due(item):
            body["due_date"] = render.iso_due(item)
        r = await _call(self, http, "POST", f"{self.API}/tasks", "the project", headers=self._headers(cfg), json=body)
        d = r.json()
        tid = str(d.get("id") or "")
        return {"title": item["text"], "url": d.get("url") or (f"https://app.todoist.com/app/task/{tid}" if tid else ""), "id": tid}


PROVIDERS: dict[str, Provider] = {p.id: p for p in (Slack(), Notion(), Linear(), Jira(), GitHubIssues(), Todoist())}

# Discord, Confluence, Asana, Trello, ClickUp, HubSpot, Salesforce and the webhook live in
# integrations.py, which builds on the classes above (so it is imported last).
from .integrations import MORE  # noqa: E402

PROVIDERS.update({p.id: p for p in MORE})
