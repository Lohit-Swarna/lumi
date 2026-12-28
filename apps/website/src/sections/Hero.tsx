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

const TILES = [
  { name: "Priya", initials: "PR", bg: "#ffd9cc" },
  { name: "Sam", initials: "SA", bg: "#d9f2e4" },
  { name: "Lena", initials: "LE", bg: "#fff1b8" },
  { name: "You", initials: "YO", bg: "#e4dcff" },
];

/**
 * The hero scene: a meeting on a screen, and Lumi at the screen's edge asking to join. Its eyes follow
 * the pointer, and Join and Not now really answer it.
 */
function HeroScene() {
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
  const pop = reduced
    ? {}
    : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, transition: { duration: 0.14 } }, transition: { duration: 0.3, ease } };

  return (
    <div className="relative mx-auto w-full max-w-[560px] pb-6 pr-10 sm:pr-16">
      <Spark size={30} className="absolute -left-3 -top-4" />
      <Spark size={18} className="absolute right-24 -top-6" delay={0.8} />

      {/* the screen */}
      <div className="sticker relative overflow-hidden rounded-[22px]">
        <div className="flex h-10 items-center gap-2 border-b-2 border-ink px-4">
          <span className="h-3 w-3 rounded-full border-2 border-ink bg-[#ff8f7a]" />
          <span className="h-3 w-3 rounded-full border-2 border-ink bg-sun" />
          <span className="h-3 w-3 rounded-full border-2 border-ink bg-[#8fdcb0]" />
          <span className="ml-2 truncate text-[13px] font-semibold">Weekly launch sync</span>
          {answer === "joined" && (
            <span className="ml-auto flex items-center gap-1.5 rounded-full border-2 border-ink bg-[#d9f2e4] px-2 py-0.5 text-[11.5px] font-bold">
              <span className="h-1.5 w-1.5 rounded-full bg-ink" /> Lumi is in
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2.5 p-3">
          {TILES.map((t) => (
            <div key={t.name} className="relative flex aspect-[4/3] items-center justify-center rounded-xl border-2 border-ink" style={{ background: t.bg }}>
              <span className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-ink bg-white text-[15px] font-bold">{t.initials}</span>
              <span className="absolute bottom-1.5 left-1.5 rounded-full border-2 border-ink bg-white px-2 text-[11.5px] font-semibold">{t.name}</span>
            </div>
          ))}
        </div>
        <div className="flex min-h-[52px] items-center border-t-2 border-ink bg-paper px-4 py-2 text-[13.5px]">
          <AnimatePresence mode="wait" initial={false}>
            <m.p key={answer} {...pop} className="leading-snug">
              {answer === "asking" && <span className="text-muted">Priya: Shall we lock the venue today?</span>}
              {answer === "joined" && (
                <span>
                  <b>Lumi's notes:</b> venue decision today. <b>Sam</b> books it by Friday.
                </span>
              )}
              {answer === "declined" && <span className="text-muted">Lumi stayed out. Nothing is heard, nothing is kept.</span>}
            </m.p>
          </AnimatePresence>
        </div>
      </div>

      {/* Lumi at the screen's edge, and its balloon */}
      <div className="absolute -right-2 bottom-0 flex flex-col items-end sm:-right-4" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          <m.div key={answer} {...pop} className="sticker relative mb-3 mr-2 w-[230px] p-4">
            {answer === "asking" && (
              <>
                <p className="text-[18px] font-bold leading-tight">Hey, can I join in?</p>
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={() => setAnswer("joined")} className="press h-9 rounded-full border-2 border-ink bg-sun px-4 text-[14.5px] font-semibold">
                    Join
                  </button>
                  <button type="button" onClick={() => setAnswer("declined")} className="press h-9 rounded-full border-2 border-ink bg-white px-3.5 text-[14.5px] font-semibold">
                    Not now
                  </button>
                </div>
              </>
            )}
            {answer === "joined" && (
              <>
                <p className="text-[18px] font-bold leading-tight">I'm in. Taking notes.</p>
                <button type="button" onClick={() => setAnswer("asking")} className="mt-2 text-[13.5px] font-semibold underline underline-offset-4">
                  Start over
                </button>
              </>
            )}
            {answer === "declined" && (
              <>
                <p className="text-[18px] font-bold leading-tight">No problem. I'll stay out.</p>
                <button type="button" onClick={() => setAnswer("asking")} className="mt-2 text-[13.5px] font-semibold underline underline-offset-4">
                  Ask me again
                </button>
              </>
            )}
            <svg aria-hidden width="30" height="22" viewBox="0 0 30 22" className="absolute -bottom-[20px] right-12">
              <path d="M2 0 L18 20 L26 0" fill="#fff" stroke="#15121f" strokeWidth="2" strokeLinejoin="round" />
              <rect x="0" y="0" width="30" height="2.5" fill="#fff" />
            </svg>
          </m.div>
        </AnimatePresence>
        <div ref={box}>
          <Mascot size={132} state={state} look={look} label="Lumi, a round lilac character with two eyes" className="drop-shadow-[5px_6px_0_rgba(21,18,31,0.9)]" />
        </div>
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
            <HeroScene />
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
