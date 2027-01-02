import { GITHUB_URL } from "../config";
import { link } from "./page";

/** What the header's menus hold. Items point at real pages and sections; nothing here leads nowhere. */
export type MenuItem = { label: string; note: string; href: string; ext?: boolean; icon: string; soon?: boolean };
export type Menu = { id: string; label: string; items: MenuItem[]; aside?: { title: string; text: string; href: string; cta: string } };

export function menus(): Menu[] {
  return [
    {
      id: "product",
      label: "Product",
      items: [
        { label: "Live answers", note: "Say “Hey Lumi” and get an answer, with where it came from", href: link("home", "features"), icon: "sparkles" },
        { label: "Notes and to-dos", note: "Decisions and action items, with names and dates", href: link("home", "features"), icon: "list" },
        { label: "Whiteboards and docs", note: "A board or a draft on screen in one sentence", href: link("home", "features"), icon: "board" },
        { label: "Slash commands", note: "Type /summary, /actions or /translate hi", href: link("home", "hey-lumi"), icon: "slash" },
        { label: "Hindi and Hinglish", note: "Notes in Hindi and Hinglish, on your computer", href: link("home", "hey-lumi"), icon: "languages", soon: true },
        { label: "On your phone", note: "Read past meetings on the same Wi-Fi", href: link("home", "features"), icon: "phone" },
      ],
      aside: { title: "See it in a real call", text: "Sit in on a pretend meeting and watch Lumi work.", href: link("use-cases", "demo"), cta: "Try the demo" },
    },
    {
      id: "integrations",
      label: "Integrations",
      items: [
        { label: "Meeting apps", note: "Google Meet, Microsoft Teams and Zoom", href: link("home", "integrations"), icon: "video" },
        { label: "Chat", note: "Post the notes to Slack or Discord", href: link("home", "integrations"), icon: "chat" },
        { label: "Docs and wikis", note: "Notion, Google Docs and Confluence", href: link("home", "integrations"), icon: "doc" },
        { label: "Task tools", note: "Linear, Jira, Asana, Trello, ClickUp and more", href: link("home", "integrations"), icon: "check" },
        { label: "CRM", note: "Log the call in HubSpot or Salesforce", href: link("home", "integrations"), icon: "users" },
        { label: "Automation", note: "A webhook for Zapier, Make or your own code", href: link("home", "integrations"), icon: "zap" },
      ],
    },
    {
      id: "use-cases",
      label: "Use cases",
      items: [
        { label: "Sales", note: "Catch what the customer asked for", href: link("home", "use-cases"), icon: "briefcase" },
        { label: "Students", note: "Lectures and study groups, in your language", href: link("home", "use-cases"), icon: "cap" },
        { label: "Teams", note: "Standups and reviews that end with owners", href: link("home", "use-cases"), icon: "users" },
        { label: "Founders", note: "Investor and customer calls, all searchable", href: link("home", "use-cases"), icon: "rocket" },
      ],
      aside: { title: "Every “Hey Lumi”", text: "Seven things people say to Lumi, with what shows up on screen.", href: link("use-cases"), cta: "See use cases" },
    },
    {
      id: "resources",
      label: "Resources",
      items: [
        { label: "Help", note: "Install, first start and common fixes", href: link("help"), icon: "help" },
        { label: "Privacy", note: "What stays on your computer", href: link("privacy"), icon: "shield" },
        { label: "Download", note: "Windows, Mac and Linux", href: link("download"), icon: "download" },
        { label: "Code signing", note: "How Lumi's installers are signed", href: link("code-signing"), icon: "key" },
        { label: "GitHub", note: "Read the code, report a problem", href: GITHUB_URL, ext: true, icon: "github" },
      ],
    },
  ];
}
