import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { GITHUB_URL } from "../config";
import { AccountButton } from "./AccountUI";
import { GitHubIcon } from "./GitHubIcon";
import { Logo } from "./Logo";
import { ButtonLink } from "./ui/Button";

export const NAV = [
  { href: "#story", label: "How it works" },
  { href: "#permissions", label: "Your rules" },
  { href: "#demo", label: "Demo" },
  { href: "#privacy", label: "Privacy" },
  { href: "#faq", label: "FAQ" },
];

export function Header() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="sticky top-0 z-40 border-b-2 border-ink bg-lilac">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-full focus:bg-white focus:px-3 focus:py-1.5 focus:text-sm"
      >
        Skip to content
      </a>
      <div className="page flex h-16 items-center justify-between gap-6">
        <a href="#top" aria-label="Lumi, back to top" className="flex shrink-0 items-center rounded-full">
          <Logo />
        </a>
        <nav aria-label="Primary" className="hidden lg:block">
          <ul className="flex items-center gap-1">
            {NAV.map((n) => (
              <li key={n.href}>
                <a href={n.href} className="rounded-full px-3.5 py-2 text-[15px] font-medium text-ink transition-colors hover:bg-ink/10">
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex items-center gap-2">
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Lumi on GitHub"
            className="hidden h-9 w-9 items-center justify-center rounded-full text-ink transition-colors hover:bg-ink/10 sm:inline-flex"
          >
            <GitHubIcon size={18} />
          </a>
          <AccountButton />
          <ButtonLink href="#download" size="sm" className="ml-1">
            Get Lumi
          </ButtonLink>
          <button
            type="button"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-ink hover:bg-ink/10 lg:hidden"
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X size={20} strokeWidth={2} /> : <Menu size={20} strokeWidth={2} />}
          </button>
        </div>
      </div>
      {open && (
        <nav id="mobile-nav" aria-label="Mobile" className="border-t-2 border-ink bg-lilac lg:hidden">
          <ul className="page flex flex-col py-3">
            {NAV.map((n) => (
              <li key={n.href}>
                <a href={n.href} onClick={() => setOpen(false)} className="block py-3 text-[18px] font-semibold text-ink">
                  {n.label}
                </a>
              </li>
            ))}
            <li className="mt-2 border-t-2 border-ink/15 pt-4">
              <ButtonLink href={GITHUB_URL} external variant="secondary" size="md" className="w-full">
                <GitHubIcon size={16} /> Lumi on GitHub
              </ButtonLink>
            </li>
          </ul>
        </nav>
      )}
    </header>
  );
}
