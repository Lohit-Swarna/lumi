import { ArrowUpRight, Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { GITHUB_URL } from "../config";
import { cn } from "../lib/cn";
import { currentPage, link } from "../lib/page";
import { AccountButton } from "./AccountUI";
import { Logo } from "./Logo";

const NAV = [
  { to: "use-cases", label: "Use cases" },
  { to: "privacy", label: "Privacy" },
] as const;

/** A floating bar of frosted glass that sits above the page. */
export function Header() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const page = currentPage();

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="fixed inset-x-0 top-0 z-40 px-3 pt-3 sm:px-5 sm:pt-4">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-full focus:bg-ink focus:px-3 focus:py-1.5 focus:text-sm focus:text-paper">
        Skip to content
      </a>
      <div
        className={cn(
          "mx-auto flex h-14 max-w-[1120px] items-center gap-2 rounded-full border px-2 pl-5 transition-[background-color,border-color,box-shadow] duration-300",
          scrolled || open ? "border-white/10 bg-[#0d0c12]/75 shadow-[0_20px_50px_-20px_rgba(0,0,0,0.8)] backdrop-blur-xl" : "border-transparent bg-transparent",
        )}
      >
        <a href={link("home")} aria-label="Lumi home" className="mr-4 flex items-center">
          <Logo />
        </a>
        <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
          {NAV.map((n) => (
            <a
              key={n.to}
              href={link(n.to)}
              aria-current={page === n.to ? "page" : undefined}
              className={cn("rounded-full px-3.5 py-2 text-[14.5px] transition-colors", page === n.to ? "text-ink" : "text-muted hover:text-ink")}
            >
              {n.label}
            </a>
          ))}
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-full px-3.5 py-2 text-[14.5px] text-muted transition-colors hover:text-ink">
            GitHub <ArrowUpRight size={13} />
          </a>
        </nav>
        <div className="ml-auto flex items-center gap-1.5">
          <div className="hidden md:block">
            <AccountButton />
          </div>
          <a href={link("download")} className="inline-flex h-10 items-center rounded-full bg-ink px-5 text-[14.5px] font-medium text-paper transition-colors hover:bg-white">
            Download
          </a>
          <button
            type="button"
            className="flex h-10 w-10 items-center justify-center rounded-full text-ink hover:bg-white/10 md:hidden"
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X size={19} strokeWidth={1.75} /> : <Menu size={19} strokeWidth={1.75} />}
          </button>
        </div>
      </div>
      {open && (
        <nav id="mobile-nav" aria-label="Mobile" className="glass mx-auto mt-2 max-w-[1120px] rounded-3xl p-2 md:hidden">
          <ul>
            {[{ to: "home", label: "Home" } as const, ...NAV, { to: "download", label: "Download" } as const].map((n) => (
              <li key={n.to}>
                <a href={link(n.to)} onClick={() => setOpen(false)} className="block rounded-2xl px-4 py-3 text-[18px] text-ink hover:bg-white/5">
                  {n.label}
                </a>
              </li>
            ))}
            <li className="flex items-center justify-between gap-3 px-4 py-3">
              <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[15px] text-muted">
                Lumi on GitHub <ArrowUpRight size={13} />
              </a>
              <AccountButton />
            </li>
          </ul>
        </nav>
      )}
    </header>
  );
}
