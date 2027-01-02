import { GITHUB_URL } from "../config";
import { link } from "../lib/page";
import { GitHubIcon } from "./GitHubIcon";
import { Logo } from "./Logo";

const GROUPS: { title: string; links: { label: string; href: string; ext?: boolean }[] }[] = [
  {
    title: "Product",
    links: [
      { label: "What you get", href: link("home", "features") },
      { label: "Hey Lumi and slash commands", href: link("home", "hey-lumi") },
      { label: "Try the demo", href: link("use-cases", "demo") },
      { label: "Download", href: link("download") },
    ],
  },
  {
    title: "Integrations",
    links: [
      { label: "Meeting apps", href: link("home", "integrations") },
      { label: "Chat and docs", href: link("home", "integrations") },
      { label: "Task tools and CRM", href: link("home", "integrations") },
      { label: "Webhooks", href: link("home", "integrations") },
    ],
  },
  {
    title: "Use cases",
    links: [
      { label: "Sales", href: link("home", "use-cases") },
      { label: "Students", href: link("home", "use-cases") },
      { label: "Teams", href: link("home", "use-cases") },
      { label: "Founders", href: link("home", "use-cases") },
    ],
  },
  {
    title: "Resources",
    links: [
      { label: "Help", href: link("help") },
      { label: "Privacy policy", href: link("privacy", "policy") },
      { label: "Code signing policy", href: link("code-signing") },
      { label: "Report a problem", href: link("help", "report") },
      { label: "GitHub", href: GITHUB_URL, ext: true },
    ],
  },
];

export function Footer() {
  return (
    <footer className="border-t border-line px-5">
      <div className="mx-auto grid max-w-[1180px] gap-10 py-16 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_1fr]">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-[14.5px] leading-relaxed text-muted">Notes from every call, written while you talk. Free for Windows and Mac, with Linux too.</p>
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className="glass mt-6 inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-[14px] text-ink">
            <GitHubIcon size={16} /> Star Lumi on GitHub
          </a>
        </div>
        {GROUPS.map((g) => (
          <nav key={g.title} aria-label={g.title}>
            <p className="text-[14px] font-semibold text-ink">{g.title}</p>
            <ul className="mt-4 space-y-2.5">
              {g.links.map((l) => (
                <li key={l.label}>
                  <a href={l.href} {...(l.ext ? { target: "_blank", rel: "noopener noreferrer" } : {})} className="text-[14.5px] text-muted transition-colors hover:text-ink">
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="mx-auto flex max-w-[1180px] flex-col gap-2 border-t border-line py-6 text-[13px] text-muted sm:flex-row sm:items-center sm:justify-between">
        <span>Lumi is free and open source. Built by Lohit Swarna.</span>
        <span>Not affiliated with Google, Microsoft, Zoom or the other apps named here.</span>
      </div>
    </footer>
  );
}
