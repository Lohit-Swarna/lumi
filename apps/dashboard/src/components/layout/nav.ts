import { Activity, BookOpen, FileText, FlaskConical, HeartPulse, LayoutDashboard, LifeBuoy, MessagesSquare, ScrollText, Search, SearchCheck, Settings, Video, type LucideIcon } from "lucide-react";

export interface NavItem { to: string; label: string; icon: LucideIcon; end?: boolean; keywords?: string }
export interface NavSection { title: string; items: NavItem[] }

export const NAV: NavSection[] = [
  {
    title: "Workspace",
    items: [
      { to: "/", label: "Overview", icon: LayoutDashboard, end: true, keywords: "home dashboard stats" },
      { to: "/meetings", label: "Meetings", icon: Video, end: true, keywords: "history calls list" },
      { to: "/transcripts", label: "Transcripts", icon: ScrollText, keywords: "transcript text captions" },
      { to: "/summaries", label: "Summaries", icon: FileText, keywords: "minutes notes action items" },
      { to: "/search", label: "Search meetings", icon: SearchCheck, keywords: "find search transcript notes action items docs" },
      { to: "/ask", label: "Ask your meetings", icon: MessagesSquare, keywords: "memory question past meetings search recall" },
    ],
  },
  {
    title: "Intelligence",
    items: [
      { to: "/searches", label: "Searches", icon: Search, keywords: "web search history queries" },
      { to: "/sources", label: "Sources", icon: BookOpen, keywords: "references citations links" },
      { to: "/activity", label: "Agent activity", icon: Activity, keywords: "agents monitor pipeline logs" },
    ],
  },
  {
    title: "System",
    items: [
      { to: "/settings", label: "Settings", icon: Settings, keywords: "preferences models audio privacy" },
      { to: "/health", label: "System health", icon: HeartPulse, keywords: "status components" },
      { to: "/playground", label: "Playground", icon: FlaskConical, keywords: "try ask translate voice" },
      { to: "/help", label: "Help", icon: LifeBuoy, keywords: "support crash report bug problem fix restart" },
    ],
  },
];
