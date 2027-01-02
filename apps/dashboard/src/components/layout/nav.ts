import { Activity, BookOpen, FileText, FlaskConical, HeartPulse, LayoutDashboard, LifeBuoy, MessagesSquare, ScrollText, Search, SearchCheck, Settings, Video, type LucideIcon } from "lucide-react";

export interface NavItem { to: string; label: string; icon: LucideIcon; end?: boolean; keywords?: string }
export interface NavSection { title: string; items: NavItem[] }

export const NAV: NavSection[] = [
  {
    title: "",
    items: [
      { to: "/", label: "Home", icon: LayoutDashboard, end: true, keywords: "overview home dashboard stats today" },
      { to: "/meetings", label: "Meetings", icon: Video, end: true, keywords: "history calls list" },
      { to: "/ask", label: "Ask Lumi", icon: MessagesSquare, keywords: "ask your meetings memory question past meetings search recall" },
      { to: "/search", label: "Search", icon: SearchCheck, keywords: "search meetings find transcript notes action items docs" },
      { to: "/summaries", label: "Summaries", icon: FileText, keywords: "minutes notes action items" },
      { to: "/transcripts", label: "Transcripts", icon: ScrollText, keywords: "transcript text captions" },
    ],
  },
  {
    title: "What Lumi looked up",
    items: [
      { to: "/searches", label: "Web searches", icon: Search, keywords: "searches web search history queries" },
      { to: "/sources", label: "Sources", icon: BookOpen, keywords: "references citations links" },
      { to: "/activity", label: "What Lumi did", icon: Activity, keywords: "agent activity monitor pipeline logs" },
    ],
  },
  {
    title: "Settings and help",
    items: [
      { to: "/settings", label: "Settings", icon: Settings, keywords: "preferences models audio privacy" },
      { to: "/help", label: "Help", icon: LifeBuoy, keywords: "support crash report bug problem fix restart" },
      { to: "/health", label: "Check-up", icon: HeartPulse, keywords: "system health status components" },
      { to: "/playground", label: "Try things out", icon: FlaskConical, keywords: "playground try ask translate voice" },
    ],
  },
];
