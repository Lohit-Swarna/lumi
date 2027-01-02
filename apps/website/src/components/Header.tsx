import { ArrowDownToLine, House, LifeBuoy, Moon, ShieldCheck, Sparkles, Sun, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { GITHUB_URL } from "../config";
import { cn } from "../lib/cn";
import { currentPage, link, type Page } from "../lib/page";
import { useTheme } from "../lib/theme";
import { AccountButton } from "./AccountUI";
import { GitHubIcon } from "./GitHubIcon";
import { Mascot } from "./Mascot";
import { Tip } from "./Tip";

const NAV: { to: Page; label: string; icon: LucideIcon }[] = [
  { to: "home", label: "Home", icon: House },
  { to: "use-cases", label: "Use cases", icon: Sparkles },
  { to: "privacy", label: "Privacy", icon: ShieldCheck },
  { to: "help", label: "Help", icon: LifeBuoy },
];

const iconBtn =
  "group relative flex h-9 min-w-9 items-center justify-center gap-2 rounded-full px-2 text-[14px] transition-colors sm:h-10 sm:min-w-10 sm:px-2.5";

/** A floating bar of frosted glass. Each page is an icon; its name shows on hover or tap, and beside the icon of the page you're on. */
export function Header() {
  const [scrolled, setScrolled] = useState(false);
  const { theme, toggle } = useTheme();
  const page = currentPage();

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  const next = theme === "dark" ? "Light mode" : "Dark mode";

  return (
    <header className="fixed inset-x-0 top-0 z-40 sm:px-5 sm:pt-4">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-full focus:bg-ink focus:px-3 focus:py-1.5 focus:text-sm focus:text-paper">
        Skip to content
      </a>
      <div
        className={cn(
          "mx-auto flex h-14 max-w-[1120px] items-center gap-1 border-b px-3 pl-4 transition-[background-color,border-color,box-shadow] duration-300 sm:rounded-full sm:border sm:px-2 sm:pl-5",
          /* On a phone the bar runs edge to edge, so nothing on the page shows above it. */
          scrolled ? "border-fx/10 bg-[var(--header-bg)] shadow-[0_20px_50px_-24px_rgba(0,0,0,0.45)] backdrop-blur-xl" : "border-transparent bg-transparent",
        )}
      >
        <a href={link("home")} aria-label="Lumi home" className="mr-1 flex shrink-0 items-center gap-2.5 sm:mr-4">
          <Mascot size={22} className="lumi-small" />
          <span className="hidden text-[20px] font-semibold tracking-[-0.035em] text-ink sm:inline">Lumi</span>
        </a>
        <nav aria-label="Primary" className="flex items-center gap-0.5 sm:gap-1">
          {NAV.map(({ to, label, icon: I }) => {
            const on = page === to;
            return (
              <a
                key={to}
                href={link(to)}
                aria-label={label}
                aria-current={on ? "page" : undefined}
                className={cn(iconBtn, on ? "bg-fx/[0.08] text-ink" : "text-muted hover:bg-fx/[0.06] hover:text-ink")}
              >
                <I size={18} strokeWidth={1.75} />
                {on && <span aria-hidden className="hidden pr-1 font-medium md:inline">{label}</span>}
                {!on && <Tip>{label}</Tip>}
              </a>
            );
          })}
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" aria-label="Lumi on GitHub" className={cn(iconBtn, "text-muted hover:bg-fx/[0.06] hover:text-ink")}>
            <GitHubIcon size={17} />
            <Tip>GitHub</Tip>
          </a>
        </nav>
        <div className="ml-auto flex items-center gap-0.5 sm:gap-1.5">
          <button type="button" onClick={toggle} aria-label={next} className={cn(iconBtn, "text-muted hover:bg-fx/[0.06] hover:text-ink")}>
            {theme === "dark" ? <Sun size={18} strokeWidth={1.75} /> : <Moon size={18} strokeWidth={1.75} />}
            <Tip>{next}</Tip>
          </button>
          <AccountButton compact />
          <a
            href={link("download")}
            aria-label="Download"
            aria-current={page === "download" ? "page" : undefined}
            className="group relative ml-1 inline-flex h-9 w-9 items-center justify-center gap-2 rounded-full bg-ink text-[14.5px] font-medium text-paper transition-colors hover:bg-ink/90 sm:h-10 sm:w-auto sm:px-5"
          >
            <ArrowDownToLine size={17} strokeWidth={2} className="sm:hidden" />
            <span aria-hidden className="hidden sm:inline">Download</span>
            <span className="sm:hidden"><Tip>Download</Tip></span>
          </a>
        </div>
      </div>
    </header>
  );
}
