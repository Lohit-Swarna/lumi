# Sharing notes: Slack, Notion, Google Docs and task tools

Each meeting page has a **Share** menu next to **Email recap**. It copies the notes, or sends them to Slack,
Notion or a task tool. The places are set up once in **Settings > Sharing**.

Code: `services/api/app/sharing/` (engine), `services/api/app/api/sharing.py` (routes),
`apps/dashboard/src/components/meeting/ShareMenu.tsx`, `apps/dashboard/src/pages/settings/Sharing.tsx`.
Tests: `services/api/tests/test_sharing.py`, `apps/dashboard/src/test/sharing.test.tsx`.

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
- **Keys only go to their own service.** Slack webhooks must be `https://hooks.slack.com/services/…` and Jira
  sites `*.atlassian.net`; Notion, Linear, GitHub and Todoist addresses are fixed in the code. A pasted
  address can't send notes or keys anywhere else.
- **Meeting text can't ping anyone.** Slack's control characters are escaped, so `<!channel>` said or typed
  in a call arrives as plain text. HTML for Google Docs is escaped too.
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

API versions: Notion `Notion-Version: 2025-09-03` (pages under a page are unchanged by its data-source
changes), Todoist API v1 (`https://api.todoist.com/api/v1/tasks`), GitHub REST `2022-11-28`, Jira REST v3,
Linear GraphQL.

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
| POST | `/api/sharing/connections/{provider}/test` | | `{ok, message}` (Slack only checks the address: a test post would reach the channel) |
| POST | `/api/meetings/{id}/share/preview` | `{target, include?, item_ids?}` | `{target, label, kind: copy\|message\|page\|tasks, destination, connected, include, markdown, html? (google_docs), tasks, all_items, warnings, empty, preview_id}` |
| POST | `/api/meetings/{id}/share` | the same plus `preview_id` | `{url, message, links?, entry}`; 409 when the notes changed since the preview or the place isn't set up, 400 for the local targets or nothing to share, 502 with a plain reason when the service refuses |
| GET | `/api/meetings/{id}/shares` | | `{shares: [{at, target, label, destination, url, count}]}` newest first |

`target`: `markdown`, `google_docs`, `slack`, `notion`, `linear`, `jira`, `github`, `todoist`.
`include` keys: `summary`, `decisions`, `action_items`, `questions`, `notes`, `docs`, `transcript`.
