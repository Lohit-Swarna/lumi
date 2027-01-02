# Sharing notes: chat, docs, task tools, CRMs and webhooks

Each meeting page has a **Share** menu next to **Email recap**. It copies the notes, or sends them to Slack,
Discord, Notion, Confluence, a task tool (Linear, Jira, GitHub Issues, Todoist, Asana, Trello, ClickUp), a CRM
(HubSpot, Salesforce) or a webhook (Zapier, Make, n8n or your own code). The places are set up once in
**Settings > Sharing**, grouped as Chat, Docs and wikis, Task tools, CRM and Automation.

Code: `services/api/app/sharing/` (engine; the places added after the first six are in `integrations.py`),
`services/api/app/api/sharing.py` (routes),
`apps/dashboard/src/components/meeting/ShareMenu.tsx`, `apps/dashboard/src/pages/settings/Sharing.tsx`.
Tests: `services/api/tests/test_sharing.py`, `services/api/tests/test_integrations.py`,
`apps/dashboard/src/test/sharing.test.tsx`.

## How it keeps Lumi's privacy promise

- **Nothing is shared by itself.** There is no automatic sharing and no setting for it. A share is one
  meeting, one place, started by the person.
- **Preview first.** Every choice opens a preview of exactly what would go where. The engine hashes what it
  showed (`preview_id`); the send draws the share again and refuses (409) if anything changed since, so
  what goes out is what the person saw.
- **Only the ticked parts.** By default: summary, decisions, open action items and open questions (the live
  notes instead of the summary when there is no summary yet). Docs, whiteboards and the transcript only
  when ticked; the transcript shows a warning. Done action items never go. There is no audio to send.
- **Task tools get action items only**, one task each, with the meeting's name and date and the owner and
  due date as said in the meeting. Nothing else from the meeting. A due date becomes the task's date only
  when it is a real date (`2027-01-08`), never a guess from words like "Friday".
- **Outside people**: when the meeting had guests, the preview says so before anything is sent.
- **Keys stay put.** Connections are kept in `share-connections.json` in Lumi's data folder (file mode
  0600, like the team server's access code). The API never returns a key or webhook address, only whether it
  is set. "Delete all my data" removes the file and the share history.
- **Keys only go to their own service.** Slack webhooks must be `https://hooks.slack.com/services/…`, Discord
  webhooks `https://discord.com/api/webhooks/…`, Jira and Confluence sites `*.atlassian.net` and Salesforce
  `*.my.salesforce.com`; Notion, Linear, GitHub, Todoist, Asana, Trello, ClickUp and HubSpot addresses are
  fixed in the code. A pasted address can't send notes or keys anywhere else. Trello's key and token go in a
  header, never in the address.
- **Webhooks only go to public addresses**: `https` only, no user name or password in the address, and never
  `localhost`, a private or link-local IP address, or names like `*.local` and `*.internal`, so a team
  server can't be pointed at its own network. (A name that a DNS server maps to a private address is not
  caught; the engine follows no redirects.)
- **Meeting text can't ping anyone.** Slack's control characters are escaped, so `<!channel>` said or typed
  in a call arrives as plain text. On Discord, `@everyone`, `@here` and `<@id>` are broken up and every
  message is sent with `allowed_mentions` empty. HTML for Google Docs, Confluence and HubSpot is escaped too.
- **Full access only.** The sharing endpoints are not in the browser extension's token scope.
- **Team server**: connections live on the server, so everyone who uses that server shares them (a team's
  Slack channel, for example). Settings > Sharing says so. Everyone on a team server already sees its
  meetings, so no separate "share to team" store was added; teams share through Slack, Notion or the recap
  email.
- Each send is logged on the computer (`settings` row `share_log`: when, where, the link; no content).

## What each place does

| Place | How | Needs |
|---|---|---|
| Copy as Markdown | copied on this computer | nothing |
| Google Docs | notes copied as formatted text, then a new Google Doc opens (`docs.new`) to paste into | nothing: no Google permission, no verification |
| Slack | one message to one channel through an incoming webhook | a webhook address |
| Notion | a new page under a chosen page (100 blocks per request, the rest appended) | an integration secret and the page |
| Linear | one issue per action item in a team | personal API key, team key |
| Jira Cloud | one issue per action item in a project | site, email, API token, project key |
| GitHub Issues | one issue per action item in a repository | fine-grained token, `owner/name` |
| Todoist | one task per action item (Inbox or a project) | API token, optional project ID |
| Discord | the notes in one channel, split into messages of up to 2000 characters (at most 10) | a channel webhook address |
| Confluence Cloud | a new page in a space, optionally under a page; title "Meeting (date)", with the time added when that title is taken | site, email, API token, space key, optional parent page |
| Asana | one task per action item in a project | personal access token, the project's link |
| Trello | one card per action item at the bottom of a list | API key, token, the board's link, optional list name (first list when empty) |
| ClickUp | one task per action item in a list | personal API token (`pk_…`), the list's link |
| HubSpot | one note with the ticked parts, optionally on one contact, company or deal | private app access token, optional record type and ID |
| Salesforce | one completed activity (Task) with the ticked parts in its description, dated the meeting's day, optionally on one record | My Domain, an External Client App's consumer key and secret, optional record ID |
| Webhook | the ticked parts as JSON (below), for Zapier, Make, n8n or your own code | an `https` address, optional signing secret |

Task tools get the same fields everywhere: the action item as the title, the meeting's name and date and the
owner and due date as said in the meeting in the description, and a real due date only for `YYYY-MM-DD`.

API versions: Notion `Notion-Version: 2025-09-03` (pages under a page are unchanged by its data-source
changes), Todoist API v1 (`https://api.todoist.com/api/v1/tasks`), GitHub REST `2022-11-28`, Jira REST v3,
Linear GraphQL, Confluence REST v2 (`/wiki/api/v2/pages`, storage format), Asana REST 1.0, Trello REST 1,
ClickUp API v2, HubSpot CRM v3 (`/crm/v3/objects/notes`, association types 202 contact, 190 company,
214 deal), Salesforce REST `v62.0` (OAuth client credentials flow, a new short-lived token for each share,
never saved), Discord webhooks (`?wait=true`).

### CRMs: HubSpot and Salesforce

CRMs get the ticked parts, like a page, not action items alone: the summary, decisions and open questions are
what a deal or account needs. When the meeting had outside guests, the preview warns before anything is sent,
as for every other place. Lumi doesn't look up contacts by the attendees' emails: it logs on the one record set
in Settings, or on none (HubSpot keeps the note under Notes; Salesforce keeps the activity unattached).

### Webhook: Zapier, Make, n8n or your own code

"Save and check" posts one sample with made-up notes (`"event": "test"`), so Zapier's **Catch Hook** and
Make's **Determine data structure** can learn the fields. No meeting is in it. A share posts:

```json
{
  "event": "meeting.shared", "version": 1, "source": "Lumi",
  "meeting": {"title": "Offsite planning", "date": "Jan 2, 2027", "day": "2027-01-02"},
  "summary": "…", "key_points": ["…"], "decisions": ["…"],
  "action_items": [{"text": "…", "owner": "Priya", "due": "Friday", "due_date": null}],
  "open_questions": ["…"], "notes": "", "docs": [], "transcript": [],
  "markdown": "# Offsite planning …", "footer": "Notes taken with Lumi…",
  "sent_at": "2027-01-02T10:00:00Z"
}
```

Parts that weren't ticked are sent empty. The preview shows this JSON (the Markdown shortened) and its hash
covers it, so what goes is what the person saw; only `sent_at` is added. Headers: `X-Lumi-Event`,
`X-Lumi-Timestamp` (Unix seconds) and, with a signing secret, `X-Lumi-Signature: sha256=<hex>`, the
HMAC-SHA256 of `<timestamp>.<body>` with the secret. To check it in your code, compute the same HMAC over the
raw body and compare, and refuse timestamps older than a few minutes.

## Setup steps for each person (in the app, no registration by Lohitt)

All of these work with keys people make themselves, so nothing has to be registered or reviewed before
release. The "How to get these" link in Settings > Sharing opens each service's own page.

- **Slack**: <https://api.slack.com/apps> → **Create New App** → From scratch → pick the workspace →
  **Incoming Webhooks** → on → **Add New Webhook to Workspace** → pick the channel → copy the address into
  Lumi. A workspace may need an admin to approve the app.
- **Notion**: <https://www.notion.so/profile/integrations> → **New integration** (internal) → copy the secret.
  Open the page for meeting notes → **…** → **Connections** → add the integration. Copy the page's link.
- **Linear**: Settings → Security & access → **Personal API keys** → new key. The team key is the prefix of
  issue numbers (ENG in ENG-12).
- **Jira Cloud**: <https://id.atlassian.com/manage-profile/security/api-tokens> → create a token. Site like
  `yourteam.atlassian.net`, the project key, and the issue type (Task by default).
- **GitHub Issues**: <https://github.com/settings/personal-access-tokens/new> → fine-grained, only the one
  repository, **Issues: Read and write**.
- **Todoist**: Settings → Integrations → **Developer** → copy the API token. A project ID is in the project's
  web address.
- **Discord**: channel → **Edit Channel** → **Integrations** → **Webhooks** → **New Webhook** → **Copy Webhook
  URL**. Needs the Manage Webhooks permission in that server.
- **Confluence Cloud**: the same kind of API token as Jira (<https://id.atlassian.com/manage-profile/security/api-tokens>).
  The space key is in the space's address (`/wiki/spaces/TEAM/…`); the parent page is any page's link.
- **Asana**: <https://app.asana.com/0/my-apps> → **Create new token**. Copy the project's link from the browser.
- **Trello**: <https://trello.com/power-ups/admin> → **New** → make a Power-Up for your workspace (any name) →
  **API key** → **Generate a new API key**. Then the **Token** link next to the key → **Allow**. Copy the
  board's link; type the list's name if it isn't the first list.
- **ClickUp**: avatar → **Settings** → **Apps** → **API Token** → **Generate** (starts with `pk_`). Copy the
  list's link (it has `/li/` in it).
- **HubSpot**: **Settings** → **Integrations** → **Private Apps** (newer accounts: **Development** → **Legacy
  apps** → private) → **Create** → scopes `crm.objects.contacts.read` and `.write`, and the same for
  companies and deals if notes go on those → copy the access token. A record's ID is the number at the end of
  its address. Needs a HubSpot super admin.
- **Salesforce**: an admin makes an **External Client App** (Setup → External Client App Manager → New): OAuth
  on, scope **Manage user data via APIs (api)**, **Enable Client Credentials Flow** on, a callback address of
  `https://localhost` (unused). Under its policies, set **Run As** to the user whose name the activities
  should carry. Copy the consumer key and secret (Settings → OAuth Settings → Consumer Key and Secret). My
  Domain is under Setup → My Domain. A record's ID is in its address (`/lightning/r/Opportunity/006…/view`).
- **Webhook**: Zapier → new Zap → **Webhooks by Zapier** → **Catch Hook** → copy the address. Make → new
  scenario → **Webhooks** → **Custom webhook** → **Add** → copy the address. n8n → **Webhook** node →
  **Production URL**. Then **Save and check** in Lumi sends the sample.

## Calendars: Google and Outlook

Both are already read, in two ways, and nothing here changes them:

- **Signed in with Google or Microsoft**: the desktop app asks separately for read-only calendar access and
  pushes a short-lived token to the engine (`apps/desktop/src-tauri/src/auth/`,
  `services/api/app/companion/calendar_providers.py`: Google Calendar API and Microsoft Graph `calendarView`).
- **Any account, or both at once**: a private calendar link (ICS) under **Settings > Joining**. Google:
  Calendar settings → the calendar → **Secret address in iCal format**. Outlook: Settings → Calendar → **Shared
  calendars** → **Publish a calendar** → ICS link.

Writing notes back into calendar events is not built: it would need write access to calendars (broader Google
and Microsoft permissions and another Google review), and Lumi's Google access stays read-only.

## Optional later: one-click connections (Lohitt)

Keys pasted by each person need nothing from Lohitt. One-click "Add to Slack" / "Connect Notion" buttons
would need apps registered by Lohitt, and are not built yet:

- **Slack app** (<https://api.slack.com/apps>, "Distribute" / public distribution) with the
  `incoming-webhook` scope and an OAuth redirect. Slack's token exchange needs the client secret, which a
  desktop app can't keep, so it would need a small web service or Slack's PKCE support for the app type.
  Listing in the Slack Marketplace needs Slack's review.
- **Notion public integration** (<https://www.notion.so/profile/integrations> → Public): OAuth with client ID
  and secret and an HTTPS redirect; same client-secret question as Slack. Notion reviews public
  integrations before they are listed.
- **Linear OAuth app** (<https://linear.app/settings/api/applications/new>): supports PKCE, so a desktop
  flow like sign-in's would work without a secret.
- **Asana OAuth app** (<https://app.asana.com/0/my-apps> → Create new app): supports PKCE too.
- **HubSpot public app** (a HubSpot developer account, <https://developers.hubspot.com>): OAuth with a client
  secret, so it needs the small web service above; listing in HubSpot's marketplace needs their review.
- **Salesforce**: one packaged External Client App that any company can install would replace each admin
  making their own. It needs a Salesforce developer org, and AppExchange listing needs Salesforce's security
  review.
- **Trello**: a public Power-Up listed in Trello's directory (Atlassian review).
- **ClickUp OAuth app** (ClickUp → Settings → Apps → Create new app): client secret, same web-service question.
- **Zapier app**: a listed "Lumi" app in Zapier's directory (<https://developer.zapier.com>) would let people
  pick Lumi instead of pasting a Catch Hook address. It needs Zapier's review and a public trigger API, which
  Lumi, running on each person's computer, doesn't have; the webhook covers this for now.

## Google Docs without a new Google permission

"Copy into a new Google Doc" needs no Google scope, so **it changes nothing in Google's verification**.
Creating the document directly from Lumi would need the `https://www.googleapis.com/auth/drive.file` scope
(only files Lumi makes; Google lists it as non-sensitive, so it needs no extra security review, but it must be
added under **Google Auth Platform → Data access** and appears on the consent screen). It would also need a
"Let Lumi save notes to Google Docs" consent step in the desktop app (like the calendar step in
`apps/desktop/src-tauri/src/auth/`) and the token pushed to the engine. That is a possible next step, not
built here.

## API

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/sharing/connections` | | `{connections: [{id, label, kind, fields, connected, values (no secrets), secrets_set, destination, help_url, connected_at}]}` |
| PUT | `/api/sharing/connections/{provider}` | `{values: {field: value}}` (an empty secret keeps the saved one) | the connection; 400 with a plain reason when a value is wrong |
| DELETE | `/api/sharing/connections/{provider}` | | 204 |
| POST | `/api/sharing/connections/{provider}/test` | | `{ok, message}` (Slack only checks the address: a test post would reach the channel; Discord reads the webhook without posting; a webhook gets one sample with made-up notes) |
| POST | `/api/meetings/{id}/share/preview` | `{target, include?, item_ids?}` | `{target, label, kind: copy\|message\|page\|tasks, destination, connected, include, markdown, html? (google_docs), tasks, all_items, warnings, empty, preview_id}` |
| POST | `/api/meetings/{id}/share` | the same plus `preview_id` | `{url, message, links?, entry}`; 409 when the notes changed since the preview or the place isn't set up, 400 for the local targets or nothing to share, 502 with a plain reason when the service refuses |
| GET | `/api/meetings/{id}/shares` | | `{shares: [{at, target, label, destination, url, count}]}` newest first |

`target`: `markdown`, `google_docs`, `slack`, `discord`, `notion`, `confluence`, `linear`, `jira`, `github`,
`todoist`, `asana`, `trello`, `clickup`, `hubspot`, `salesforce`, `webhook`. `kind` in connections and
previews: `message`, `page`, `tasks`, `crm` or `webhook` (and `copy` for the two local targets); a webhook
preview also has `payload`, the JSON that is sent.
`include` keys: `summary`, `decisions`, `action_items`, `questions`, `notes`, `docs`, `transcript`.
