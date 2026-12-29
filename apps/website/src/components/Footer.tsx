import { GITHUB_URL, ISSUES_URL } from "../config";
import { Logo } from "./Logo";

const GROUPS: { title: string; links: { label: string; href: string; ext?: boolean }[] }[] = [
  {
    title: "Lumi",
    links: [
      { label: "How it works", href: "#how" },
      { label: "Hey Lumi", href: "#use-cases" },
      { label: "Your rules", href: "#permissions" },
      { label: "Try the demo", href: "#demo" },
    ],
  },
  {
    title: "Get it",
    links: [
      { label: "Windows", href: "#download" },
      { label: "Mac", href: "#download" },
      { label: "Linux", href: "#download" },
      { label: "FAQ", href: "#faq" },
    ],
  },
  {
    title: "Open source",
    links: [
      { label: "GitHub", href: GITHUB_URL, ext: true },
      { label: "Report a problem", href: ISSUES_URL, ext: true },
      { label: "Privacy", href: "#privacy" },
    ],
  },
];

export function Footer() {
  return (
    <footer className="bg-paper">
      <div className="frame grid border-b border-line md:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div className="border-b border-line p-5 sm:p-10 md:border-b-0 md:border-r">
          <Logo />
          <p className="mt-4 max-w-xs text-[15px] leading-relaxed text-muted">Your meeting companion for Windows and Mac. It always asks first.</p>
        </div>
        {GROUPS.map((g, i) => (
          <nav key={g.title} aria-label={g.title} className={"border-b border-line p-5 sm:p-10 md:border-b-0 " + (i < GROUPS.length - 1 ? "md:border-r" : "")}>
            <p className="text-[14px] text-muted">{g.title}</p>
            <ul className="mt-4 space-y-2.5">
              {g.links.map((l) => (
                <li key={l.label}>
                  <a href={l.href} {...(l.ext ? { target: "_blank", rel: "noopener noreferrer" } : {})} className="text-[15.5px] text-ink/85 hover:text-lilac">
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="frame flex flex-col gap-2 px-5 py-6 text-[13.5px] text-muted sm:flex-row sm:items-center sm:justify-between sm:px-10">
        <span>Lumi is free and open source. Built by Lohit Swarna.</span>
        <span>Not affiliated with Google, Microsoft or Zoom.</span>
      </div>
    </footer>
  );
}
