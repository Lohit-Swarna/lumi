import { ArrowRight, Download, Play } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Mascot, type MascotState } from "../components/Mascot";
import { ButtonLink } from "../components/ui/Button";
import { OS_LABEL, PRIMARY_DOWNLOAD } from "../lib/os";
import { useRelease } from "../lib/release";
import { useOS } from "../lib/useOS";
import { useReducedMotion } from "../lib/useReducedMotion";
import { ProductShot } from "./ProductShot";

const ease = [0.22, 1, 0.36, 1] as const;

type Answer = "asking" | "joined" | "declined";

/** The hero's orb. It follows the pointer with its eyes and really answers Join and Not now. */
function AskingOrb() {
  const reduced = useReducedMotion();
  const [answer, setAnswer] = useState<Answer>("asking");
  const [look, setLook] = useState({ x: 0, y: 0 });
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (reduced) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = box.current?.getBoundingClientRect();
        if (!r) return;
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height / 2);
        const clamp = (v: number) => Math.max(-1, Math.min(1, v));
        setLook({ x: clamp(dx / 420), y: clamp(dy / 320) });
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
    };
  }, [reduced]);

  const state: MascotState = answer === "joined" ? "listening" : answer === "declined" ? "paused" : look.x === 0 && look.y === 0 ? "asking" : "idle";

  return (
    <div className="relative flex flex-col items-center gap-5 sm:flex-row sm:items-center sm:gap-6">
      <div ref={box} className="relative">
        <div aria-hidden className="lumi-aura absolute inset-[-40%] -z-10 rounded-full" />
        <Mascot size={148} state={state} look={look} label="Lumi, a glowing violet orb with eyes" />
      </div>

      <div className="relative w-[290px]" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          <m.div
            key={answer}
            initial={reduced ? false : { opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? undefined : { opacity: 0, y: -4, transition: { duration: 0.15 } }}
            transition={{ duration: 0.3, ease }}
            className="bubble rounded-xl border border-line-strong bg-surface-1/95 p-4 text-left shadow-[0_18px_40px_-18px_rgba(0,0,0,0.55)] backdrop-blur light:shadow-[0_18px_40px_-20px_rgba(23,22,27,0.3)]"
          >
            {answer === "asking" && (
              <>
                <p className="text-[15px] font-medium text-fg">Hey, can I join in?</p>
                <p className="mt-1 text-[13px] text-muted">Weekly launch sync · Google Meet</p>
                <div className="mt-3.5 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setAnswer("joined")}
                    className="h-8 rounded-md bg-violet-strong px-3.5 text-[13.5px] font-medium text-white transition-colors hover:bg-violet-strong/90"
                  >
                    Join
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnswer("declined")}
                    className="h-8 rounded-md border border-line-strong px-3.5 text-[13.5px] text-muted transition-colors hover:bg-surface-2 hover:text-fg"
                  >
                    Not now
                  </button>
                </div>
              </>
            )}
            {answer === "joined" && (
              <>
                <p className="flex items-center gap-2 text-[15px] font-medium text-fg">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-ok opacity-60" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-ok" />
                  </span>
                  I'm in. Taking notes.
                </p>
                <p className="mt-1.5 text-[13px] leading-relaxed text-muted">Say "Hey Lumi" if you need anything. You'll get a recap before the call ends.</p>
                <button type="button" onClick={() => setAnswer("asking")} className="mt-3 text-[13px] text-violet hover:underline">
                  Start over
                </button>
              </>
            )}
            {answer === "declined" && (
              <>
                <p className="text-[15px] font-medium text-fg">No problem. I'll stay out.</p>
                <p className="mt-1.5 text-[13px] leading-relaxed text-muted">Nothing is heard, nothing is kept. I'll ask again next meeting.</p>
                <button type="button" onClick={() => setAnswer("asking")} className="mt-3 text-[13px] text-violet hover:underline">
                  Ask me again
                </button>
              </>
            )}
          </m.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

export function HeroCTA({ center = false }: { center?: boolean }) {
  const os = useOS();
  const release = useRelease();
  const key = PRIMARY_DOWNLOAD[os];
  const file = release.status === "ready" && key ? release.files[key] : undefined;
  return (
    <div className={"flex flex-col gap-3 sm:flex-row " + (center ? "sm:justify-center" : "")}>
      {file ? (
        <ButtonLink href={file} size="lg" className="cta-glow">
          <Download size={16} strokeWidth={1.75} /> Download for {OS_LABEL[os]}
        </ButtonLink>
      ) : (
        <ButtonLink href="#download" size="lg" className="cta-glow">
          Get Lumi <ArrowRight size={16} strokeWidth={1.75} />
        </ButtonLink>
      )}
      <ButtonLink href="#demo" variant="secondary" size="lg">
        <Play size={15} strokeWidth={1.75} /> See it in a call
      </ButtonLink>
    </div>
  );
}

export function Hero() {
  const reduced = useReducedMotion();
  const release = useRelease();
  const fade = (delay: number) =>
    reduced ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.7, delay, ease } };

  return (
    <section id="top" aria-labelledby="hero-title" className="hero relative overflow-hidden pt-10 sm:pt-16">
      <div aria-hidden className="hero-bg pointer-events-none absolute inset-0 -z-10" />
      <div className="page text-center">
        <m.a
          {...fade(0)}
          href="#download"
          className="group inline-flex items-center gap-2 rounded-full border border-line bg-surface-1/70 py-1 pl-1.5 pr-3 text-[13px] text-muted backdrop-blur transition-colors hover:border-line-strong hover:text-fg"
        >
          <span className="rounded-full bg-violet-soft px-2 py-0.5 text-[12px] font-medium text-violet">
            {release.status === "ready" ? `New · ${release.version}` : "Free"}
          </span>
          {release.status === "ready" ? "Lumi is out for Mac, Windows and Linux" : "Open source. First release coming soon"}
          <ArrowRight size={13} strokeWidth={1.75} className="transition-transform group-hover:translate-x-0.5" />
        </m.a>

        <m.div {...fade(0.05)} className="mt-10 flex justify-center">
          <AskingOrb />
        </m.div>

        <m.h1
          {...fade(0.1)}
          id="hero-title"
          className="mx-auto mt-10 max-w-[900px] text-display font-semibold text-fg text-balance"
        >
          Meet Lumi. <span className="text-gradient">It asks before it joins.</span>
        </m.h1>

        <m.p {...fade(0.16)} className="mx-auto mt-6 max-w-[620px] text-[18px] leading-relaxed text-muted text-pretty sm:text-[19px]">
          A small companion at the edge of your screen. When a call starts, Lumi asks to join, then takes the notes, answers
          questions and shares a recap. It runs on your computer, and it's free.
        </m.p>

        <m.div {...fade(0.22)} className="mt-9">
          <HeroCTA center />
          <p className="mt-5 text-[13.5px] text-faint">Works with Google Meet, Microsoft Teams and Zoom</p>
        </m.div>
      </div>

      <m.div
        {...(reduced ? {} : { initial: { opacity: 0, y: 40 }, animate: { opacity: 1, y: 0 }, transition: { duration: 1, delay: 0.3, ease } })}
        className="page mt-16 sm:mt-20"
      >
        <ProductShot />
      </m.div>
    </section>
  );
}
