/** Demo answers for sharing: copying works; sending to other apps needs the real Lumi, so nothing is connected. */
import { ApiError } from "../api";
import { meetingPageHtml, meetingPageMarkdown } from "../exporters";
import type { MeetingDetail, ShareConnection, SharePreview, ShareTarget } from "../types";

const FIELDS: Record<string, ShareConnection["fields"]> = {
  slack: [{ key: "webhook_url", label: "Webhook address", secret: true, required: true, placeholder: "https://hooks.slack.com/services/…", hint: "" }],
  notion: [{ key: "token", label: "Integration secret", secret: true, required: true, placeholder: "ntn_…", hint: "" }],
  linear: [{ key: "api_key", label: "Personal API key", secret: true, required: true, placeholder: "lin_api_…", hint: "" }],
  jira: [{ key: "api_token", label: "API token", secret: true, required: true, placeholder: "", hint: "" }],
  github: [{ key: "token", label: "Access token", secret: true, required: true, placeholder: "github_pat_…", hint: "" }],
  todoist: [{ key: "token", label: "API token", secret: true, required: true, placeholder: "", hint: "" }],
  discord: [{ key: "webhook_url", label: "Webhook address", secret: true, required: true, placeholder: "https://discord.com/api/webhooks/…", hint: "" }],
  confluence: [{ key: "api_token", label: "API token", secret: true, required: true, placeholder: "", hint: "" }],
  asana: [{ key: "token", label: "Personal access token", secret: true, required: true, placeholder: "", hint: "" }],
  trello: [{ key: "token", label: "Token", secret: true, required: true, placeholder: "", hint: "" }],
  clickup: [{ key: "token", label: "Personal API token", secret: true, required: true, placeholder: "pk_…", hint: "" }],
  hubspot: [{ key: "token", label: "Private app access token", secret: true, required: true, placeholder: "pat-…", hint: "" }],
  salesforce: [{ key: "client_secret", label: "Consumer secret", secret: true, required: true, placeholder: "", hint: "" }],
  webhook: [{ key: "url", label: "Webhook address", secret: true, required: true, placeholder: "https://hooks.zapier.com/hooks/catch/…", hint: "" }],
};
const LABELS: Record<string, [string, ShareConnection["kind"]]> = {
  slack: ["Slack", "message"], notion: ["Notion", "page"], linear: ["Linear", "tasks"], jira: ["Jira", "tasks"],
  github: ["GitHub Issues", "tasks"], todoist: ["Todoist", "tasks"], discord: ["Discord", "message"],
  confluence: ["Confluence", "page"], asana: ["Asana", "tasks"], trello: ["Trello", "tasks"], clickup: ["ClickUp", "tasks"],
  hubspot: ["HubSpot", "crm"], salesforce: ["Salesforce", "crm"], webhook: ["Webhook", "webhook"],
};

export function demoShareConnections(): ShareConnection[] {
  return Object.entries(LABELS).map(([id, [label, kind]]) => ({
    id: id as ShareConnection["id"], label, kind, help_url: "", fields: FIELDS[id], connected: false, values: {}, secrets_set: {}, destination: "", connected_at: null,
  }));
}

export function demoConnectShare(): never {
  throw new ApiError(400, "The demo can only copy notes. Set up Slack, Notion, task tools, CRMs and webhooks in the Lumi app.");
}

export function demoSharePreview(d: MeetingDetail, target: ShareTarget): SharePreview {
  const page = { detail: d, artifacts: [] };
  const local = target === "markdown" || target === "google_docs";
  const [label, kind] = LABELS[target] ?? [target === "markdown" ? "Markdown" : "Google Docs", "message"];
  return {
    target, label, kind: local ? "copy" : kind, destination: label, connected: local,
    include: { summary: true, decisions: true, action_items: true, questions: true, notes: !d.meeting.summary, docs: false, transcript: false },
    markdown: meetingPageMarkdown(page), html: target === "google_docs" ? meetingPageHtml(page) : undefined,
    tasks: [], all_items: [], warnings: local ? [] : [`${label} isn't set up yet. Add it in Settings > Sharing.`], empty: false, preview_id: "demo",
  };
}
