import { GITHUB_URL, ISSUES_URL } from "../config";
import { GitHubIcon } from "./GitHubIcon";
import { Logo } from "./Logo";

const COLS: { title: string; links: { label: string; href: string; ext?: boolean }[] }[] = [
  {
    title: "Lumi",
    links: [
      { label: "How it works", href: "#how-it-works" },
      { label: "Permissions", href: "#permissions" },
      { label: "Features", href: "#features" },
      { label: "Demo", href: "#demo" },
    ],
  },
  {
    title: "Get it",
    links: [
      { label: "Download", href: "#download" },
      { label: "Pricing", href: "#pricing" },
      { label: "Privacy", href: "#privacy" },
      { label: "FAQ", href: "#faq" },
    ],
  },
  {
    title: "Project",
    links: [
      { label: "GitHub", href: GITHUB_URL, ext: true },
      { label: "Report a problem", href: ISSUES_URL, ext: true },
    ],
  },
];

export function Footer() {
  return (
    <footer className="border-t border-line">
      <div className="page grid gap-12 py-16 md:grid-cols-[1.3fr_2fr]">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-[14px] leading-relaxed text-muted">Your meeting companion. Private by design.</p>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-6 inline-flex items-center gap-2 text-[13.5px] text-muted transition-colors duration-150 hover:text-fg"
          >
            <GitHubIcon size={15} /> Lumi on GitHub
          </a>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-8 sm:grid-cols-3">
          {COLS.map((c) => (
            <div key={c.title}>
              <h2 className="text-[12.5px] font-medium text-faint">{c.title}</h2>
              <ul className="mt-4 space-y-2.5">
                {c.links.map((l) => (
                  <li key={l.label}>
                    <a
                      href={l.href}
                      {...(l.ext ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                      className="text-[14px] text-muted transition-colors duration-150 hover:text-fg"
                    >
                      {l.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="border-t border-line">
        <div className="page flex flex-col gap-2 py-6 text-[12.5px] text-faint sm:flex-row sm:items-center sm:justify-between">
          <span>Lumi is free and open source.</span>
          <span>Not affiliated with Google, Microsoft, Zoom or Botato.</span>
        </div>
      </div>
    </footer>
  );
}
