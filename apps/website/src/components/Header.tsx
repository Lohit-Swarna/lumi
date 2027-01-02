import {
  BookOpen, Briefcase, CheckSquare, ChevronDown, Download, FileText, GraduationCap, HelpCircle, KeyRound, Languages, LayoutGrid,
  ListChecks, Menu as MenuIcon, MessageSquare, Moon, Rocket, ShieldCheck, Slash, Smartphone, Sparkles, Sun, Users, Video, X, Zap,
  ArrowRight, type LucideIcon,
} from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { IconTile, type Tone } from "./ui/IconTile";
import { cn } from "../lib/cn";
import { menus, type Menu } from "../lib/menu";
import { currentPage, link } from "../lib/page";
import { useTheme } from "../lib/theme";
import { useReducedMotion } from "../lib/useReducedMotion";
import { AccountButton } from "./AccountUI";
import { GitHubIcon } from "./GitHubIcon";
import { Mascot } from "./Mascot";

const ICONS: Record<string, LucideIcon> = {
  sparkles: Sparkles, list: ListChecks, board: LayoutGrid, slash: Slash, languages: Languages, phone: Smartphone, video: Video,
  chat: MessageSquare, doc: FileText, check: CheckSquare, users: Users, zap: Zap, briefcase: Briefcase, cap: GraduationCap,
  rocket: Rocket, help: HelpCircle, shield: ShieldCheck, download: Download, key: KeyRound, book: BookOpen,
};

function Soon() {
  return <span className="shrink-0 whitespace-nowrap rounded-full bg-[var(--note-amber)] px-1.5 py-px text-[11px] font-medium text-ink">Coming soon</span>;
}

const TONES: Record<string, Tone> = {
  sparkles: "violet", list: "mint", board: "amber", slash: "ink", languages: "rose", phone: "sky", video: "violet", chat: "rose", doc: "amber",
  check: "mint", zap: "amber", briefcase: "sky", cap: "violet", users: "mint", rocket: "rose", shield: "mint", key: "ink", download: "violet", help: "sky", github: "ink",
};

function ItemIcon({ name, size = 32 }: { name: string; size?: number }) {
  if (name === "github")
    return (
      <IconTile tone="ink" size={size}>
        <GitHubIcon size={size * 0.5} />
      </IconTile>
    );
  return <IconTile icon={ICONS[name] ?? Sparkles} tone={TONES[name] ?? "violet"} size={size} />;
}

/** One dropdown: a grid of links with a short note each, and sometimes a highlighted card beside them. */
function Panel({ menu, onPick }: { menu: Menu; onPick: () => void }) {
  return (
    <div className={cn("grid gap-2 p-2.5", menu.aside ? "w-[780px] grid-cols-[1fr_240px]" : menu.items.length > 4 ? "w-[620px]" : "w-[420px]")}>
      <ul className={cn("grid gap-0.5", menu.items.length > 4 ? "grid-cols-2" : "grid-cols-1")}>
        {menu.items.map((it) => (
          <li key={it.label}>
            <a
              href={it.href}
              onClick={onPick}
              {...(it.ext ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              className="group flex gap-3 rounded-xl p-2.5 transition-colors hover:bg-fx/[0.06] focus-visible:bg-fx/[0.06]"
            >
              <span className="mt-0.5 transition-transform duration-300 ease-[var(--mm-ease)] group-hover:-translate-y-0.5 group-hover:scale-105">
                <ItemIcon name={it.icon} />
              </span>
              <span>
                <span className="flex items-center gap-2 text-[14.5px] font-medium text-ink">{it.label}{it.soon && <Soon />}</span>
                <span className="mt-0.5 block text-[13px] leading-snug text-muted">{it.note}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      {menu.aside && (
        <a href={menu.aside.href} onClick={onPick} className="art-card grain-soft group relative flex min-h-[220px] flex-col justify-end overflow-hidden rounded-xl p-4 text-white">
          <Mascot size={44} className="absolute right-3 top-3 transition-transform duration-500 ease-[var(--mm-ease)] group-hover:-translate-y-1 group-hover:rotate-6" />
          <span className="text-[15px] font-semibold">{menu.aside.title}</span>
          <span className="mt-1 text-[13px] leading-snug text-white/85">{menu.aside.text}</span>
          <span className="mt-3 inline-flex items-center gap-1.5 text-[13.5px] font-medium">
            {menu.aside.cta} <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
          </span>
        </a>
      )}
    </div>
  );
}

/**
 * The header: frosted glass once you scroll, menus that open on hover or click (and close with Escape),
 * and a full menu on phones.
 */
export function Header() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const [mobileSection, setMobileSection] = useState<string | null>("product");
  const { theme, toggle } = useTheme();
  const reduced = useReducedMotion();
  const page = currentPage();
  const all = menus();
  const bar = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(null);
        setMobile(false);
      }
    };
    const click = (e: MouseEvent) => {
      if (bar.current && !bar.current.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener("keydown", key);
    window.addEventListener("mousedown", click);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("mousedown", click);
    };
  }, []);
  useEffect(() => {
    document.documentElement.style.overflow = mobile ? "hidden" : "";
  }, [mobile]);

  const next = theme === "dark" ? "Light mode" : "Dark mode";
  const enter = (id: string) => {
    window.clearTimeout(closeTimer.current);
    setOpen(id);
  };
  const leave = () => {
    closeTimer.current = window.setTimeout(() => setOpen(null), 160);
  };

  return (
    <header className="fixed inset-x-0 top-0 z-40 px-3 pt-3 sm:px-5">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-ink focus:px-3 focus:py-1.5 focus:text-sm focus:text-paper">
        Skip to content
      </a>
      <div
        ref={bar}
        className={cn(
          "relative mx-auto flex h-14 max-w-[1180px] items-center gap-1 rounded-2xl px-2.5 pl-4 transition-[background-color,border-color,box-shadow] duration-300",
          scrolled || open ? "glass-strong" : "border border-transparent",
        )}
      >
        <a href={link("home")} aria-label="Lumi home" className="mr-3 flex shrink-0 items-center gap-2 lg:mr-6">
          <Mascot size={24} className="lumi-small" />
          <span className="text-[20px] font-bold tracking-[-0.03em] text-ink">Lumi</span>
        </a>

        <nav aria-label="Primary" className="hidden items-center lg:flex" onMouseLeave={leave}>
          {all.map((mnu) => (
            <div key={mnu.id} className="relative" onMouseEnter={() => enter(mnu.id)}>
              <button
                type="button"
                aria-expanded={open === mnu.id}
                aria-controls={`menu-${mnu.id}`}
                onClick={() => setOpen(open === mnu.id ? null : mnu.id)}
                className={cn("flex items-center gap-1 rounded-lg px-3 py-2 text-[15px] transition-colors", open === mnu.id ? "text-ink" : "text-muted hover:text-ink")}
              >
                {mnu.label}
                <ChevronDown size={14} className={cn("transition-transform duration-200", open === mnu.id && "rotate-180")} aria-hidden />
              </button>
            </div>
          ))}
          <a href={link("privacy")} aria-current={page === "privacy" ? "page" : undefined} className="rounded-lg px-3 py-2 text-[15px] text-muted transition-colors hover:text-ink">
            Privacy
          </a>
          <AnimatePresence>
            {open && (
              <m.div
                key="panel"
                id={`menu-${open}`}
                initial={reduced ? false : { opacity: 0, y: 8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reduced ? undefined : { opacity: 0, y: 6, scale: 0.98, transition: { duration: 0.12 } }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                onMouseEnter={() => window.clearTimeout(closeTimer.current)}
                className="glass-menu absolute left-24 top-[calc(100%+8px)] origin-top-left rounded-2xl"
              >
                <Panel menu={all.find((x) => x.id === open)!} onPick={() => setOpen(null)} />
              </m.div>
            )}
          </AnimatePresence>
        </nav>

        <div className="ml-auto flex items-center gap-1 sm:gap-1.5">
          <button type="button" onClick={toggle} aria-label={next} title={next} className="flex size-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-fx/[0.06] hover:text-ink">
            {theme === "dark" ? <Sun size={17} strokeWidth={1.75} /> : <Moon size={17} strokeWidth={1.75} />}
          </button>
          <span className="hidden sm:block"><AccountButton compact /></span>
          <a
            href={link("download")}
            aria-current={page === "download" ? "page" : undefined}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-ink px-4 text-[14.5px] font-medium text-paper shadow-[0_8px_20px_-10px_rgba(90,62,214,0.6)] transition-[transform,background-color] hover:-translate-y-px hover:bg-ink/90"
          >
            <Download size={15} strokeWidth={2} className="hidden sm:block" /> Download
          </a>
          <button type="button" onClick={() => setMobile(true)} aria-label="Open menu" aria-expanded={mobile} className="flex size-10 items-center justify-center rounded-lg text-ink lg:hidden">
            <MenuIcon size={20} />
          </button>
        </div>
      </div>

      {/* phones and tablets: a full menu */}
      <AnimatePresence>
        {mobile && (
          <m.div
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reduced ? undefined : { opacity: 0 }}
            className="fixed inset-0 z-50 overflow-y-auto bg-[var(--paper)]/95 px-5 pb-10 pt-4 backdrop-blur-xl lg:hidden"
          >
            <div className="flex h-14 items-center justify-between">
              <a href={link("home")} className="flex items-center gap-2" onClick={() => setMobile(false)}>
                <Mascot size={24} /> <span className="text-[20px] font-bold tracking-[-0.03em] text-ink">Lumi</span>
              </a>
              <button type="button" onClick={() => setMobile(false)} aria-label="Close menu" className="flex size-10 items-center justify-center rounded-lg text-ink">
                <X size={22} />
              </button>
            </div>
            <nav aria-label="Menu" className="mt-4">
              {all.map((mnu) => (
                <div key={mnu.id} className="border-b border-line">
                  <button
                    type="button"
                    aria-expanded={mobileSection === mnu.id}
                    onClick={() => setMobileSection(mobileSection === mnu.id ? null : mnu.id)}
                    className="flex w-full items-center justify-between py-4 text-left text-[19px] font-semibold text-ink"
                  >
                    {mnu.label}
                    <ChevronDown size={18} className={cn("transition-transform", mobileSection === mnu.id && "rotate-180")} />
                  </button>
                  {mobileSection === mnu.id && (
                    <ul className="pb-3">
                      {mnu.items.map((it) => (
                        <li key={it.label}>
                          <a href={it.href} onClick={() => setMobile(false)} {...(it.ext ? { target: "_blank", rel: "noopener noreferrer" } : {})} className="flex items-center gap-3 rounded-lg py-2.5">
                            <ItemIcon name={it.icon} size={30} />
                            <span>
                              <span className="flex items-center gap-2 text-[16px] text-ink">{it.label}{it.soon && <Soon />}</span>
                              <span className="block text-[13.5px] text-muted">{it.note}</span>
                            </span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
              <a href={link("privacy")} onClick={() => setMobile(false)} className="block border-b border-line py-4 text-[19px] font-semibold text-ink">Privacy</a>
            </nav>
            <div className="mt-6 flex items-center gap-3">
              <a href={link("download")} className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-ink text-[16px] font-medium text-paper">
                <Download size={17} /> Download Lumi
              </a>
              <AccountButton compact />
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </header>
  );
}
