import { ArrowRight, Download, Play } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Mascot, type MascotState } from "../components/Mascot";
import { ButtonLink } from "../components/ui/Button";
import { OS_LABEL, PRIMARY_DOWNLOAD } from "../lib/os";
import { useRelease } from "../lib/release";
import { useOS } from "../lib/useOS";
import { useReducedMotion } from "../lib/useReducedMotion";

const ease = [0.22, 1, 0.36, 1] as const;

type Answer = "asking" | "joined" | "declined";

/** A four-point sparkle: Lumi is a little light. */
export function Spark({ size = 22, className, delay = 0 }: { size?: number; className?: string; delay?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className={className}>
      <path
        className="spark"
        style={{ animationDelay: `${delay}s` }}
        d="M12 0c.9 6.4 2.6 8.9 12 12-9.4 3.1-11.1 5.6-12 12-.9-6.4-2.6-8.9-12-12C9.4 8.9 11.1 6.4 12 0Z"
        fill="#ffd23f"
        stroke="#15121f"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The hero's Lumi. Its eyes follow the pointer, and it really answers Join and Not now. */
function AskingLumi() {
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
        const clamp = (v: number) => Math.max(-1, Math.min(1, v));
        setLook({ x: clamp((e.clientX - (r.left + r.width / 2)) / 420), y: clamp((e.clientY - (r.top + r.height / 2)) / 320) });
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
    };
  }, [reduced]);

  const moved = look.x !== 0 || look.y !== 0;
  const state: MascotState = answer === "joined" ? "listening" : answer === "declined" ? "paused" : moved ? "idle" : "asking";

  return (
    <div className="relative mx-auto w-full max-w-[520px]">
      <Spark size={34} className="absolute left-[6%] top-[8%]" />
      <Spark size={20} className="absolute right-[12%] top-[2%]" delay={0.8} />
      <Spark size={26} className="absolute bottom-[14%] left-[2%]" delay={1.6} />

      <div className="relative z-10 ml-auto w-[min(300px,82%)]" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          <m.div
            key={answer}
            initial={reduced ? false : { opacity: 0, y: 8, rotate: -1 }}
            animate={{ opacity: 1, y: 0, rotate: 0 }}
            exit={reduced ? undefined : { opacity: 0, y: -6, transition: { duration: 0.14 } }}
            transition={{ duration: 0.3, ease }}
            className="sticker relative p-5"
          >
            {answer === "asking" && (
              <>
                <p className="text-[20px] font-bold leading-tight">Hey, can I join in?</p>
                <p className="mt-1 text-[14px] text-muted">Weekly launch sync · Google Meet</p>
                <div className="mt-4 flex gap-2">
                  <button type="button" onClick={() => setAnswer("joined")} className="press h-10 rounded-full border-2 border-ink bg-sun px-5 text-[15px] font-semibold">
                    Join
                  </button>
                  <button type="button" onClick={() => setAnswer("declined")} className="press h-10 rounded-full border-2 border-ink bg-white px-4 text-[15px] font-semibold">
                    Not now
                  </button>
                </div>
              </>
            )}
            {answer === "joined" && (
              <>
                <p className="text-[20px] font-bold leading-tight">I'm in. Taking notes.</p>
                <p className="mt-1.5 text-[14px] leading-snug text-muted">Say "Hey Lumi" if you need me. You'll get a recap before the call ends.</p>
                <button type="button" onClick={() => setAnswer("asking")} className="mt-3 text-[14px] font-semibold underline underline-offset-4">
                  Start over
                </button>
              </>
            )}
            {answer === "declined" && (
              <>
                <p className="text-[20px] font-bold leading-tight">No problem. I'll stay out.</p>
                <p className="mt-1.5 text-[14px] leading-snug text-muted">Nothing heard, nothing kept. I'll ask again next meeting.</p>
                <button type="button" onClick={() => setAnswer("asking")} className="mt-3 text-[14px] font-semibold underline underline-offset-4">
                  Ask me again
                </button>
              </>
            )}
            {/* balloon tail pointing down-left at Lumi */}
            <svg aria-hidden width="34" height="26" viewBox="0 0 34 26" className="absolute -bottom-[24px] left-10">
              <path d="M2 0 L10 24 L28 0" fill="#fff" stroke="#15121f" strokeWidth="2" strokeLinejoin="round" />
              <rect x="0" y="0" width="34" height="2.5" fill="#fff" />
            </svg>
          </m.div>
        </AnimatePresence>
      </div>

      <div ref={box} className="relative -mt-2 w-fit">
        <Mascot size={250} state={state} look={look} label="Lumi, a round lilac character with two eyes" className="drop-shadow-[6px_8px_0_rgba(21,18,31,0.9)]" />
      </div>
    </div>
  );
}

export function HeroCTA({ center = false, dark = false }: { center?: boolean; dark?: boolean }) {
  const os = useOS();
  const release = useRelease();
  const key = PRIMARY_DOWNLOAD[os];
  const file = release.status === "ready" && key ? release.files[key] : undefined;
  return (
    <div className={"flex flex-col gap-3 sm:flex-row " + (center ? "sm:justify-center" : "")}>
      {file ? (
        <ButtonLink href={file} size="lg" variant={dark ? "ink" : "primary"}>
          <Download size={18} strokeWidth={2.25} /> Download for {OS_LABEL[os]}
        </ButtonLink>
      ) : (
        <ButtonLink href="#download" size="lg" variant={dark ? "ink" : "primary"}>
          Get Lumi <ArrowRight size={18} strokeWidth={2.25} />
        </ButtonLink>
      )}
      <ButtonLink href="#demo" variant="secondary" size="lg">
        <Play size={16} strokeWidth={2.25} /> Watch a meeting
      </ButtonLink>
    </div>
  );
}

const TICKER = ["Asks before it joins", "Writes the notes", "Answers with sources", "Recap before you leave", "Runs on your computer", "Free and open source"];

export function Hero() {
  const reduced = useReducedMotion();
  const release = useRelease();
  const fade = (delay: number) =>
    reduced ? {} : { initial: { opacity: 0, y: 16 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.6, delay, ease } };

  return (
    <>
      <section id="top" aria-labelledby="hero-title" className="relative overflow-hidden bg-lilac">
        <div className="page grid items-center gap-10 pb-16 pt-12 sm:pt-16 lg:grid-cols-[1.25fr_1fr] lg:gap-6 lg:pb-24 lg:pt-20">
          <div>
            <m.a
              {...fade(0)}
              href="#download"
              className="inline-flex items-center gap-2 rounded-full border-2 border-ink bg-white px-3.5 py-1.5 text-[14px] font-semibold"
            >
              <span className="h-2.5 w-2.5 rounded-full border-2 border-ink bg-sun" aria-hidden />
              {release.status === "ready" ? `Lumi ${release.version} is out` : "Free and open source. First release soon"}
            </m.a>
            <m.h1 {...fade(0.05)} id="hero-title" className="mt-7 text-[clamp(2.7rem,1rem+4.4vw,5rem)] leading-[0.95] tracking-[-0.035em] text-ink text-balance">
              Your meetings, minus the note‑taking.
            </m.h1>
            <m.p {...fade(0.12)} className="mt-7 max-w-[560px] text-[19px] leading-relaxed text-ink/80 sm:text-[20px]">
              Lumi is a small friend at the edge of your screen. When a call starts, it asks to join, then writes the notes,
              answers questions and shares a recap. It runs on your computer, and it's free.
            </m.p>
            <m.div {...fade(0.18)} className="mt-9">
              <HeroCTA />
              <p className="mt-6 text-[14.5px] font-medium text-ink/75">Works with Google Meet, Microsoft Teams and Zoom.</p>
            </m.div>
          </div>
          <m.div {...(reduced ? {} : { initial: { opacity: 0, scale: 0.92 }, animate: { opacity: 1, scale: 1 }, transition: { duration: 0.7, delay: 0.15, ease } })}>
            <AskingLumi />
          </m.div>
        </div>
      </section>

      <div className="overflow-hidden border-y-2 border-ink bg-ink py-3.5 text-paper" aria-hidden>
        <div className="ticker">
          {[0, 1].map((k) => (
            <div key={k} className="flex shrink-0 items-center">
              {TICKER.map((t) => (
                <span key={t} className="flex items-center gap-6 px-6 text-[17px] font-bold tracking-[-0.01em] [font-stretch:115%]">
                  {t}
                  <span className="text-sun">✦</span>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
