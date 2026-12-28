import { GITHUB_URL, ISSUES_URL } from "../config";
import { Logo } from "./Logo";

const LINKS: { label: string; href: string; ext?: boolean }[] = [
  { label: "How it works", href: "#story" },
  { label: "Your rules", href: "#permissions" },
  { label: "Privacy", href: "#privacy" },
  { label: "Download", href: "#download" },
  { label: "FAQ", href: "#faq" },
  { label: "GitHub", href: GITHUB_URL, ext: true },
  { label: "Report a problem", href: ISSUES_URL, ext: true },
];

export function Footer() {
  return (
    <footer className="border-t-2 border-ink bg-ink text-paper">
      <div className="page flex flex-col gap-10 py-14 md:flex-row md:items-start md:justify-between">
        <div>
          <Logo light />
          <p className="mt-4 max-w-xs text-[15px] leading-relaxed text-paper/70">Your meeting companion. It always asks first.</p>
        </div>
        <nav aria-label="Footer">
          <ul className="grid grid-cols-2 gap-x-12 gap-y-3 sm:grid-cols-3">
            {LINKS.map((l) => (
              <li key={l.label}>
                <a
                  href={l.href}
                  {...(l.ext ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                  className="text-[15px] text-paper/80 transition-colors hover:text-sun"
                >
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <div className="border-t border-paper/15">
        <div className="page flex flex-col gap-2 py-6 text-[13.5px] text-paper/60 sm:flex-row sm:items-center sm:justify-between">
          <span>Lumi is free and open source. Built by Lohit Swarna.</span>
          <span>Not affiliated with Google, Microsoft or Zoom.</span>
        </div>
      </div>
    </footer>
  );
}
