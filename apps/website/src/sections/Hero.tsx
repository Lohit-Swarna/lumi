import { ArrowRight } from "lucide-react";
import { m } from "motion/react";
import { GitHubIcon } from "../components/GitHubIcon";
import { ButtonLink } from "../components/ui/Button";
import { GITHUB_URL } from "../config";
import { useReducedMotion } from "../lib/useReducedMotion";
import { HeroVisual } from "./HeroVisual";

const ease = [0.22, 1, 0.36, 1] as const;

export function Hero() {
  const reduced = useReducedMotion();
  const fade = (delay: number) =>
    reduced
      ? {}
      : { initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.7, delay, ease } };

  return (
    <section id="top" aria-labelledby="hero-title" className="relative overflow-hidden pt-14 pb-20 sm:pt-20 sm:pb-28">
      {/* glow 1 of 2 on the page */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-[340px] -z-10 h-[620px] w-[1100px] -translate-x-1/2 rounded-full opacity-70 blur-3xl light:opacity-60"
        style={{
          background:
            "radial-gradient(closest-side, color-mix(in oklab, var(--mm-violet) 22%, transparent), color-mix(in oklab, var(--mm-blue) 10%, transparent) 55%, transparent)",
        }}
      />
      <div className="page">
        <div>
          <m.a
            {...fade(0)}
            href="#pricing"
            className="group inline-flex items-center gap-2 rounded-sm border border-line bg-surface-1 py-1 pl-1 pr-2.5 text-[12.5px] text-muted transition-colors duration-150 hover:border-line-strong hover:text-fg"
          >
            <span className="whitespace-nowrap rounded-[4px] bg-violet-soft px-1.5 py-0.5 font-mono text-[11px] text-violet">
              Apache-2.0
            </span>
            <span className="whitespace-nowrap">
              Free and open source<span className="hidden sm:inline">, self-hosted</span>
            </span>
            <ArrowRight size={13} strokeWidth={1.75} className="transition-transform duration-150 group-hover:translate-x-0.5" />
          </m.a>

          <m.h1 {...fade(0.05)} id="hero-title" className="mt-7 max-w-[1000px] text-display font-semibold text-fg text-balance">
            The meeting assistant that runs on your own machine.
          </m.h1>

          <m.p {...fade(0.12)} className="mt-6 max-w-[640px] text-[18px] leading-relaxed text-muted text-pretty sm:text-[19px]">
            MeetMind AI joins your Google Meet, transcribes it live and answers when someone says{" "}
            <span className="text-fg">&ldquo;Hey Nova&rdquo;</span>, with sources you can click. Language model,
            speech and search all run on your hardware. No paid AI APIs, no audio sent to anyone else.
          </m.p>

          <m.div {...fade(0.18)} className="mt-9 flex flex-wrap items-center gap-3">
            <ButtonLink href="#install" size="lg">
              Get started
              <ArrowRight size={16} strokeWidth={1.75} />
            </ButtonLink>
            <ButtonLink href={GITHUB_URL} external variant="secondary" size="lg">
              <GitHubIcon size={16} />
              View on GitHub
            </ButtonLink>
            <a href="#demo" className="ml-1 px-2 text-[14px] text-muted underline-offset-4 transition-colors hover:text-fg hover:underline">
              Try the demo
            </a>
          </m.div>
        </div>

        <m.div
          {...(reduced
            ? {}
            : { initial: { opacity: 0, y: 24 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.9, delay: 0.25, ease } })}
          className="mt-14 sm:mt-16"
        >
          <HeroVisual />
          <p className="mt-4 text-center text-[12.5px] text-faint">
            Illustration. The assistant shows itself as a participant, and everyone sees that the meeting is transcribed.
          </p>
        </m.div>
      </div>
    </section>
  );
}
