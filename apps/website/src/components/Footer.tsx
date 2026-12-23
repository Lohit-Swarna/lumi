import { DOCS_URL, GITHUB_URL, ISSUES_URL, LICENSE_URL, THIRD_PARTY_URL } from "../config";
import { Logo } from "./Logo";

const COLS: { title: string; links: { label: string; href: string; ext?: boolean }[] }[] = [
  {
    title: "Product",
    links: [
      { label: "Features", href: "#features" },
      { label: "How it works", href: "#how-it-works" },
      { label: "Demo", href: "#demo" },
      { label: "Privacy", href: "#privacy" },
      { label: "Pricing", href: "#pricing" },
    ],
  },
  {
    title: "Get started",
    links: [
      { label: "Install", href: "#install" },
      { label: "Desktop app", href: "#downloads" },
      { label: "Technology", href: "#stack" },
      { label: "FAQ", href: "#faq" },
    ],
  },
  {
    title: "Project",
    links: [
      { label: "GitHub", href: GITHUB_URL, ext: true },
      { label: "Documentation", href: DOCS_URL, ext: true },
      { label: "Issues", href: ISSUES_URL, ext: true },
      { label: "License (Apache-2.0)", href: LICENSE_URL, ext: true },
      { label: "Third-party licenses", href: THIRD_PARTY_URL, ext: true },
    ],
  },
];

export function Footer() {
  return (
    <footer className="border-t border-line">
      <div className="page grid gap-12 py-16 md:grid-cols-[1.3fr_2fr]">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-[14px] leading-relaxed text-muted">
            The open-source meeting assistant that runs on your own machine.
          </p>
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
          <span>MeetMind AI. Free and open source under Apache-2.0.</span>
          <span>Not affiliated with Google, Microsoft or Botato.</span>
        </div>
      </div>
    </footer>
  );
}
