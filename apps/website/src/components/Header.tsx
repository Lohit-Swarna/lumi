import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { GITHUB_URL } from "../config";
import { AccountButton } from "./AccountUI";
import { GitHubIcon } from "./GitHubIcon";
import { Logo } from "./Logo";

export const NAV = [
  { href: "#how", label: "How it works" },
  { href: "#use-cases", label: "Hey Lumi" },
  { href: "#permissions", label: "Your rules" },
  { href: "#privacy", label: "Privacy" },
  { href: "#faq", label: "FAQ" },
];

const cell = "flex h-full items-center border-r border-line px-5 text-[15px] text-ink transition-colors hover:bg-white/[0.04]";

/** The header is a row of cells split by hairlines, with the download as a solid black cell at the end. */
export function Header() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-paper/75 backdrop-blur-xl">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:bg-ink focus:text-paper focus:px-3 focus:py-1.5 focus:text-sm"
      >
        Skip to content
      </a>
      <div className="flex h-[52px] items-stretch">
        <a href="#top" aria-label="Lumi, back to top" className="flex items-center border-r border-line px-5">
          <Logo />
        </a>
        <nav aria-label="Primary" className="hidden lg:flex">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className={cell}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className="flex-1" />
        <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={"hidden border-l sm:flex " + cell}>
          <GitHubIcon size={16} />
          <span className="ml-2">GitHub</span>
        </a>
        <div className="hidden items-center border-r border-line px-2 empty:hidden sm:flex">
          <AccountButton />
        </div>
        <a href="#download" className="flex items-center bg-ink px-5 text-[15px] font-medium text-paper transition-colors hover:bg-white">
          Download
        </a>
        <button
          type="button"
          className="flex w-[52px] items-center justify-center border-l border-line text-ink lg:hidden"
          aria-expanded={open}
          aria-controls="mobile-nav"
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X size={20} strokeWidth={1.75} /> : <Menu size={20} strokeWidth={1.75} />}
        </button>
      </div>
      {open && (
        <nav id="mobile-nav" aria-label="Mobile" className="border-t border-line bg-paper lg:hidden">
          <ul className="flex flex-col">
            {NAV.map((n) => (
              <li key={n.href} className="border-b border-line">
                <a href={n.href} onClick={() => setOpen(false)} className="block px-5 py-4 text-[20px] tracking-[-0.02em] text-ink">
                  {n.label}
                </a>
              </li>
            ))}
            <li className="flex items-center justify-between gap-4 px-5 py-4">
              <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-[16px] text-ink">
                <GitHubIcon size={16} /> Lumi on GitHub
              </a>
              <AccountButton />
            </li>
          </ul>
        </nav>
      )}
    </header>
  );
}
