import { ArrowRight, Download, Puzzle } from "lucide-react";
import { m } from "motion/react";
import { ButtonLink } from "../components/ui/Button";
import { DOWNLOAD_URLS } from "../config";
import { OS_LABEL, primaryDownload } from "../lib/os";
import { useOS } from "../lib/useOS";
import { useReducedMotion } from "../lib/useReducedMotion";
import { HeroVisual } from "./HeroVisual";

const ease = [0.22, 1, 0.36, 1] as const;

export function DownloadButtons({ size = "lg" }: { size?: "md" | "lg" }) {
  const os = useOS();
  const primary = primaryDownload(os, DOWNLOAD_URLS);
  const chrome = DOWNLOAD_URLS.chrome;
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
      <ButtonLink href={primary.href} size={size} data-os={os}>
        <Download size={16} strokeWidth={1.75} />
        {primary.label}
      </ButtonLink>
      <ButtonLink href={chrome || "#download"} external={Boolean(chrome)} variant="secondary" size={size}>
        <Puzzle size={16} strokeWidth={1.75} />
        Add to Chrome
      </ButtonLink>
    </div>
  );
}

export function Hero() {
  const reduced = useReducedMotion();
  const os = useOS();
  const primary = primaryDownload(os, DOWNLOAD_URLS);
  const fade = (delay: number) =>
    reduced
      ? {}
      : { initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.7, delay, ease } };

  return (
    <section id="top" aria-labelledby="hero-title" className="relative overflow-hidden pt-12 pb-20 sm:pt-16 sm:pb-28 lg:pt-24">
      {/* the page's one soft glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute right-[-10%] top-[40px] -z-10 h-[680px] w-[900px] rounded-full opacity-70 blur-3xl light:opacity-30"
        style={{
          background:
            "radial-gradient(closest-side, color-mix(in oklab, var(--mm-violet) 20%, transparent), color-mix(in oklab, var(--mm-blue) 8%, transparent) 60%, transparent)",
        }}
      />
      <div className="page grid items-center gap-14 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.1fr)] lg:gap-14">
        <div>
          <m.a
            {...fade(0)}
            href="#pricing"
            className="group inline-flex items-center gap-2 rounded-sm border border-line bg-surface-1 py-1 pl-1 pr-2.5 text-[12.5px] text-muted transition-colors duration-150 hover:border-line-strong hover:text-fg"
          >
            <span className="rounded-[4px] bg-violet-soft px-1.5 py-0.5 text-[11.5px] font-medium text-violet">Free</span>
            <span className="whitespace-nowrap">Sign in with Google, GitHub, Microsoft or Claude</span>
            <ArrowRight size={13} strokeWidth={1.75} className="transition-transform duration-150 group-hover:translate-x-0.5" />
          </m.a>

          <m.h1 {...fade(0.05)} id="hero-title" className="mt-7 text-[clamp(2.5rem,1.2rem+3.4vw,4rem)] leading-[1.03] tracking-[-0.045em] font-semibold text-fg text-balance">
            The meeting companion that asks before it joins.
          </m.h1>

          <m.p {...fade(0.12)} className="mt-6 max-w-[560px] text-[18px] leading-relaxed text-muted text-pretty">
            Lumi waits quietly at the edge of your screen. When a call starts, it asks to join, then comes into Google Meet,
            Microsoft Teams or Zoom as its own participant named Lumi. It takes notes, answers in writing with sources and
            drafts docs as people talk. It all happens on your computer.
          </m.p>

          <m.div {...fade(0.18)} className="mt-9">
            <DownloadButtons />
            <p className="mt-4 text-[13px] text-faint">
              {primary.ready ? `Free for ${OS_LABEL[os]}.` : os === "mac" || os === "windows" || os === "linux" ? `Coming soon for ${OS_LABEL[os]}.` : "For macOS, Windows and Linux."}{" "}
              <a href="#download" className="text-muted underline-offset-4 transition-colors hover:text-fg hover:underline">
                Other platforms
              </a>
            </p>
          </m.div>
        </div>

        <m.div
          {...(reduced
            ? {}
            : { initial: { opacity: 0, y: 24 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.9, delay: 0.2, ease } })}
        >
          <HeroVisual />
        </m.div>
      </div>
    </section>
  );
}
