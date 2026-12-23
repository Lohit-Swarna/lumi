import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { GITHUB_URL } from "../config";
import { cn } from "../lib/cn";
import { GitHubIcon } from "./GitHubIcon";
import { Logo } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";
import { ButtonLink } from "./ui/Button";

export const NAV = [
  { href: "#features", label: "Features" },
  { href: "#how-it-works", label: "How it works" },
  { href: "#demo", label: "Demo" },
  { href: "#privacy", label: "Privacy" },
  { href: "#pricing", label: "Pricing" },
  { href: "#install", label: "Install" },
  { href: "#faq", label: "FAQ" },
];

export function Header() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header
      className={cn(
        "sticky top-0 z-40 border-b transition-colors duration-200",
        scrolled || open ? "border-line bg-bg" : "border-transparent bg-bg/0",
      )}
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-sm focus:bg-surface-2 focus:px-3 focus:py-1.5 focus:text-sm"
      >
        Skip to content
      </a>
      <div className="page flex h-14 items-center justify-between gap-6">
        <a href="#top" aria-label="MeetMind AI, back to top" className="shrink-0 rounded-sm">
          <Logo />
        </a>
        <nav aria-label="Primary" className="hidden lg:block">
          <ul className="flex items-center gap-1">
            {NAV.map((n) => (
              <li key={n.href}>
                <a
                  href={n.href}
                  className="rounded-sm px-3 py-1.5 text-[13.5px] text-muted transition-colors duration-150 hover:text-fg"
                >
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex items-center gap-1.5">
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden h-8 items-center gap-2 rounded-sm px-2.5 text-[13.5px] text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg sm:inline-flex"
          >
            <GitHubIcon size={15} />
            GitHub
          </a>
          <ThemeToggle />
          <ButtonLink href="#install" size="sm" className="ml-1">
            Get started
          </ButtonLink>
          <button
            type="button"
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm text-muted hover:bg-surface-2 hover:text-fg lg:hidden"
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X size={18} strokeWidth={1.75} /> : <Menu size={18} strokeWidth={1.75} />}
          </button>
        </div>
      </div>
      {open && (
        <nav id="mobile-nav" aria-label="Mobile" className="border-t border-line bg-bg lg:hidden">
          <ul className="page flex flex-col py-3">
            {NAV.map((n) => (
              <li key={n.href}>
                <a
                  href={n.href}
                  onClick={() => setOpen(false)}
                  className="block rounded-sm py-2.5 text-[15px] text-muted hover:text-fg"
                >
                  {n.label}
                </a>
              </li>
            ))}
            <li className="mt-3 flex gap-2 border-t border-line pt-4">
              <ButtonLink href="#install" size="md" className="flex-1" onClick={() => setOpen(false)}>
                Get started
              </ButtonLink>
              <ButtonLink href={GITHUB_URL} external variant="secondary" size="md" className="flex-1">
                <GitHubIcon size={15} /> GitHub
              </ButtonLink>
            </li>
          </ul>
        </nav>
      )}
    </header>
  );
}
