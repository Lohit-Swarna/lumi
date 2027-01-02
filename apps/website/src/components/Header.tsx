import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { GITHUB_URL } from "../config";
import { cn } from "../lib/cn";
import { currentPage, link, type Page } from "../lib/page";
import { useTheme } from "../lib/theme";
import { AccountButton } from "./AccountUI";
import { Mascot } from "./Mascot";

const NAV: { to: Page; label: string }[] = [
  { to: "home", label: "Home" },
  { to: "use-cases", label: "Use cases" },
  { to: "privacy", label: "Privacy" },
  { to: "help", label: "Help" },
];

/** A plain bar: the name on the left, the pages as words, and Download on the right. It gets a hairline once you scroll. */
export function Header() {
  const [scrolled, setScrolled] = useState(false);
  const { theme, toggle } = useTheme();
  const page = currentPage();

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  const next = theme === "dark" ? "Light mode" : "Dark mode";

  return (
    <header className={cn("fixed inset-x-0 top-0 z-40 border-b transition-colors duration-200", scrolled ? "border-line bg-[var(--header-bg)]" : "border-transparent bg-transparent")}>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-ink focus:px-3 focus:py-1.5 focus:text-sm focus:text-paper">
        Skip to content
      </a>
      <div className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-x-2 px-5 md:h-16 md:flex-nowrap">
        <a href={link("home")} aria-label="Lumi home" className="mr-3 flex h-14 shrink-0 items-center gap-2 sm:mr-8 md:h-auto">
          <Mascot size={22} className="lumi-small" />
          <span className="text-[20px] font-bold tracking-[-0.03em] text-ink">Lumi</span>
        </a>
        <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
          {NAV.map(({ to, label }) => (
            <a
              key={to}
              href={link(to)}
              aria-current={page === to ? "page" : undefined}
              className={cn(
                "rounded-md px-3 py-1.5 text-[15px] transition-colors",
                page === to ? "text-ink underline decoration-[var(--mm-mark-strong)] decoration-2 underline-offset-[7px]" : "text-muted hover:text-ink",
              )}
            >
              {label}
            </a>
          ))}
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" aria-label="Lumi on GitHub" className="rounded-md px-3 py-1.5 text-[15px] text-muted transition-colors hover:text-ink">
            GitHub
          </a>
        </nav>
        {/* phones: the same pages as a short row under the name */}
        <nav aria-label="Pages" className="order-last -mx-2 flex w-full items-center gap-1 pb-2 md:hidden">
          {NAV.filter((n) => n.to !== "home").map(({ to, label }) => (
            <a key={to} href={link(to)} aria-current={page === to ? "page" : undefined} className={cn("rounded-md px-2 py-1 text-[14.5px]", page === to ? "text-ink underline decoration-[var(--mm-mark-strong)] decoration-2 underline-offset-[6px]" : "text-muted")}>
              {label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          <button type="button" onClick={toggle} aria-label={next} title={next} className="flex size-9 items-center justify-center rounded-md text-muted transition-colors hover:bg-fx/[0.06] hover:text-ink">
            {theme === "dark" ? <Sun size={17} strokeWidth={1.75} /> : <Moon size={17} strokeWidth={1.75} />}
          </button>
          <AccountButton compact />
          <a
            href={link("download")}
            aria-current={page === "download" ? "page" : undefined}
            className="ml-1 inline-flex h-9 items-center rounded-md bg-ink px-4 text-[14.5px] font-medium text-paper transition-colors hover:bg-ink/85"
          >
            Download
          </a>
        </div>
      </div>
    </header>
  );
}
