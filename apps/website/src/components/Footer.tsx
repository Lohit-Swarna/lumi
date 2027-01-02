import { GITHUB_URL } from "../config";
import { link } from "../lib/page";
import { Logo } from "./Logo";

const GROUPS: { title: string; links: { label: string; href: string; ext?: boolean }[] }[] = [
  {
    title: "Lumi",
    links: [
      { label: "Home", href: link("home") },
      { label: "Use cases", href: link("use-cases") },
      { label: "Try the demo", href: link("use-cases", "demo") },
      { label: "Privacy policy", href: link("privacy", "policy") },
    ],
  },
  {
    title: "Get it",
    links: [
      { label: "Windows", href: link("download") },
      { label: "Mac", href: link("download") },
      { label: "Linux", href: link("download") },
      { label: "Questions", href: link("download", "faq") },
      { label: "Help", href: link("help") },
    ],
  },
  {
    title: "Open source",
    links: [
      { label: "GitHub", href: GITHUB_URL, ext: true },
      { label: "Report a problem", href: link("help", "report") },
      { label: "Code signing policy", href: link("code-signing") },
    ],
  },
];

export function Footer() {
  return (
    <footer className="border-t border-line px-5">
      <div className="mx-auto grid max-w-[1120px] gap-10 py-16 md:grid-cols-[1.5fr_1fr_1fr_1fr]">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-[14.5px] leading-relaxed text-muted">Notes from every call, written while you talk. Free for Windows and Mac.</p>
        </div>
        {GROUPS.map((g) => (
          <nav key={g.title} aria-label={g.title}>
            <p className="text-[13px] text-muted">{g.title}</p>
            <ul className="mt-4 space-y-2.5">
              {g.links.map((l) => (
                <li key={l.label}>
                  <a href={l.href} {...(l.ext ? { target: "_blank", rel: "noopener noreferrer" } : {})} className="text-[15px] text-ink/85 transition-colors hover:text-lilac">
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="mx-auto flex max-w-[1120px] flex-col gap-2 border-t border-line py-6 text-[13px] text-muted sm:flex-row sm:items-center sm:justify-between">
        <span>Lumi is free and open source. Built by Lohit Swarna.</span>
        <span>Not affiliated with Google, Microsoft or Zoom.</span>
      </div>
    </footer>
  );
}
