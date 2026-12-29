import { ArrowRight, Download } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Mascot, type MascotState } from "../components/Mascot";
import { cn } from "../lib/cn";
import { OS_LABEL, PRIMARY_DOWNLOAD, type OS } from "../lib/os";
import { useRelease } from "../lib/release";
import { useOS } from "../lib/useOS";
import { useReducedMotion } from "../lib/useReducedMotion";

const ease = [0.22, 1, 0.36, 1] as const;

type Answer = "asking" | "joined" | "declined";

/** The two download cells side by side: the visitor's computer first, the other one beside it. */
export function HeroCTA({ center = false, dark = false }: { center?: boolean; dark?: boolean }) {
  const os = useOS();
  const release = useRelease();
  const desktop: OS = os === "mac" || os === "windows" || os === "linux" ? os : "windows";
  const other: OS = desktop === "mac" ? "windows" : "mac";
  const fileFor = (o: OS) => {
    const key = PRIMARY_DOWNLOAD[o];
    return release.status === "ready" && key ? release.files[key] : undefined;
  };
  const phone = os === "mobile";
  const first = fileFor(desktop);
  const second = fileFor(other);
  const solid = dark ? "bg-paper text-ink hover:bg-sun" : "bg-ink text-paper hover:bg-violet-brand";
  const ghost = dark ? "text-paper hover:bg-paper/10" : "bg-white/70 text-ink hover:bg-ink hover:text-paper";
  return (
    <div className={cn("flex flex-col gap-3", center && "items-center")}>
      <div className={cn("inline-flex border", dark ? "border-paper" : "border-ink")}>
        {phone ? (
          <a href="#download" className={cn("btn-sq inline-flex h-13 items-center gap-2 px-6 text-[16px] font-medium", solid)}>
            Get Lumi for your computer <ArrowRight size={17} strokeWidth={2} />
          </a>
        ) : (
          <>
            <a href={first ?? "#download"} className={cn("btn-sq inline-flex h-13 items-center gap-2 px-6 text-[16px] font-medium", solid)}>
              {first && <Download size={17} strokeWidth={2} />}
              Download for {OS_LABEL[desktop] === "macOS" ? "Mac" : OS_LABEL[desktop]}
            </a>
            <a
              href={second ?? "#download"}
              className={cn("btn-sq inline-flex h-13 items-center border-l px-6 text-[16px] font-medium", dark ? "border-paper" : "border-ink", ghost)}
            >
              {other === "mac" ? "Mac" : "Windows"}
            </a>
          </>
        )}
      </div>
      <p className={cn("text-[14px]", dark ? "text-paper/70" : "text-muted")}>
        {phone
          ? "Lumi is made for Windows and Mac. Open this page on your computer to install it."
          : release.status === "ready"
            ? `Lumi ${release.version}. Free, no account needed to try.`
            : "Free and open source. The first release is almost ready."}
      </p>
    </div>
  );
}

/** Lumi on its colour block, asking to join. Its eyes follow the pointer, and Join and Not now really answer it. */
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
        setLook({ x: clamp((e.clientX - (r.left + r.width / 2)) / 500), y: clamp((e.clientY - (r.top + r.height / 2)) / 360) });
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
    : { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, transition: { duration: 0.12 } }, transition: { duration: 0.3, ease } };

  return (
    <>
      <div aria-live="polite" className="w-[236px] lg:mb-[56px]">
        <AnimatePresence mode="wait" initial={false}>
          <m.div key={answer} {...pop} className="rounded-2xl border border-line bg-white px-4 py-3.5 text-left shadow-[0_18px_40px_-24px_rgba(17,16,20,0.45)]">
            {answer === "asking" && (
              <>
                <p className="text-[15px] leading-snug">
                  <b className="font-semibold">Lumi</b> · Hey, can I join in?
                </p>
                <div className="mt-3 flex gap-1.5">
                  <button type="button" onClick={() => setAnswer("joined")} className="btn-sq h-8 bg-ink px-3.5 text-[13.5px] font-medium text-paper hover:bg-violet-brand">
                    Join
                  </button>
                  <button type="button" onClick={() => setAnswer("declined")} className="btn-sq h-8 border border-line px-3 text-[13.5px] font-medium hover:border-ink">
                    Not now
                  </button>
                </div>
              </>
            )}
            {answer === "joined" && (
              <>
                <p className="text-[15px] leading-snug">
                  <b className="font-semibold">Lumi</b> · I'm in. Taking notes.
                </p>
                <button type="button" onClick={() => setAnswer("asking")} className="mt-2 text-[13px] text-muted underline underline-offset-4">
                  Start over
                </button>
              </>
            )}
            {answer === "declined" && (
              <>
                <p className="text-[15px] leading-snug">
                  <b className="font-semibold">Lumi</b> · No problem. I'll stay out.
                </p>
                <button type="button" onClick={() => setAnswer("asking")} className="mt-2 text-[13px] text-muted underline underline-offset-4">
                  Ask me again
                </button>
              </>
            )}
          </m.div>
        </AnimatePresence>
      </div>
      <div ref={box} className="hidden lg:block">
        <Mascot size={104} state={state} look={look} label="Lumi, a violet oval with two eyes" />
      </div>
    </>
  );
}

/** Colour blocks that sit on the bottom edge of the hero, with Lumi resting on them. */
function Blocks() {
  return (
    <>
      <div aria-hidden className="pointer-events-none absolute bottom-0 left-0 h-[150px] w-[110px] sm:h-[240px] sm:w-[200px]">
        <div className="rise absolute bottom-0 left-0 h-[46%] w-[64%] bg-lilac" />
        <div className="rise absolute bottom-[46%] left-0 h-[36%] w-[32%] rounded-t-full bg-violet-brand" style={{ animationDelay: "120ms" }} />
        <div className="rise absolute bottom-0 left-[64%] h-[25%] w-[30%] rounded-full bg-sun" style={{ animationDelay: "240ms" }} />
        <div className="float absolute bottom-[46%] left-[36%] w-[30%]">
          <Mascot size={60} tone="lilac" className="h-auto w-full" />
        </div>
      </div>
      <div aria-hidden className="pointer-events-none absolute bottom-0 right-0 h-[170px] w-[120px] sm:h-[280px] sm:w-[220px]">
        <div className="rise absolute bottom-0 right-0 h-[62%] w-[56%] bg-sun" style={{ animationDelay: "80ms" }} />
        <div className="rise absolute bottom-0 right-[56%] h-[22%] w-[27%] bg-violet-brand" style={{ animationDelay: "200ms" }} />
        <div className="rise absolute bottom-[62%] right-[6%] h-[30%] w-[38%] rounded-[50%] bg-lilac lg:hidden" style={{ animationDelay: "320ms" }} />
      </div>
    </>
  );
}

const MARQUEE = ["Asks before it joins", "Takes the notes", "Answers when you say “Hey Lumi”", "Opens a whiteboard on your screen", "Recap before you leave", "Runs on your computer", "Free and open source"];

export function Hero() {
  const reduced = useReducedMotion();
  const fade = (delay: number) =>
    reduced ? {} : { initial: { opacity: 0, y: 18 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.7, delay, ease } };

  return (
    <>
      <section id="top" aria-labelledby="hero-title" className="border-b border-line">
        <div className="frame relative overflow-hidden">
          <div className="relative z-10 flex min-h-[calc(100svh-52px-58px)] flex-col items-center px-5 pb-[190px] pt-16 text-center sm:pb-[300px] sm:pt-24 lg:min-h-[680px] lg:justify-center lg:pb-24 lg:pt-20">
            <m.p {...fade(0)} className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1 text-[13.5px] text-muted">
              <span className="h-[7px] w-[7px] rounded-full bg-violet-brand" aria-hidden />
              <span>
                <span className="hidden sm:inline">Your meeting companion for </span>
                <span className="sm:hidden">For </span>Windows and Mac
              </span>
            </m.p>
            <m.h1 {...fade(0.06)} id="hero-title" className="mt-7 max-w-[960px] text-[clamp(3rem,0.9rem+6vw,6.25rem)] leading-[0.96] tracking-[-0.055em] text-ink text-balance">
              Lumi takes the notes. You take part.
              <span className="caret" aria-hidden />
            </m.h1>
            <m.p {...fade(0.14)} className="mt-7 max-w-[560px] text-[18px] leading-relaxed text-muted sm:text-[20px]">
              A small companion at the edge of your screen. It asks before it joins your call, then takes the notes, answers when
              you say “Hey Lumi” and shares a recap. It all runs on your computer.
            </m.p>
            <m.div {...fade(0.2)} className="mt-10">
              <HeroCTA center />
            </m.div>
            <m.div {...fade(0.3)} className="mt-10 flex items-end gap-3 lg:absolute lg:bottom-[168px] lg:right-[10px] lg:z-20 lg:mt-0">
              <AskingLumi />
            </m.div>
          </div>
          <Blocks />
        </div>
      </section>

      <div className="border-b border-line" aria-hidden>
        <div className="frame overflow-hidden py-4">
          <div className="marquee">
            {[0, 1].map((k) => (
              <div key={k} className="flex shrink-0 items-center">
                {MARQUEE.map((t) => (
                  <span key={t} className="flex items-center gap-7 px-7 text-[17px] tracking-[-0.02em] text-ink">
                    {t}
                    <span className="inline-block h-[14px] w-[11px] rounded-[50%] bg-violet-brand" />
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
