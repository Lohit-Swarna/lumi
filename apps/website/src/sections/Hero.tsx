import { ArrowRight, Download, Play } from "lucide-react";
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

const label = (o: OS) => (o === "mac" ? "Mac" : OS_LABEL[o]);

/** The main download for the visitor's computer, with the other computer and the demo beside it. */
export function HeroCTA({ center = false }: { center?: boolean; dark?: boolean }) {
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
  const pill = "inline-flex h-13 items-center gap-2 rounded-full px-7 text-[16px] font-medium transition-colors duration-200";
  return (
    <div className={cn("flex flex-col gap-4", center && "items-center")}>
      <div className={cn("flex flex-col gap-3 sm:flex-row", center && "items-center")}>
        {phone ? (
          <a href="#download" className={cn(pill, "bg-ink text-paper shadow-[0_10px_30px_-10px_rgba(214,204,255,0.5)] hover:bg-white")}>
            Get Lumi for your computer <ArrowRight size={17} strokeWidth={2} />
          </a>
        ) : (
          <>
            <a href={first ?? "#download"} className={cn(pill, "bg-ink text-paper shadow-[0_10px_30px_-10px_rgba(214,204,255,0.5)] hover:bg-white")}>
              {first ? <Download size={17} strokeWidth={2} /> : null}
              Download for {label(desktop)}
            </a>
            <a href={second ?? "#download"} className={cn(pill, "glass text-ink hover:bg-white/10")}>
              Get it for {label(other)}
            </a>
          </>
        )}
        <a href="#demo" className={cn(pill, "px-5 text-ink/80 hover:text-ink")}>
          <Play size={15} strokeWidth={2} /> Watch it work
        </a>
      </div>
      <p className="text-[14px] text-muted">
        {phone
          ? "Lumi is made for Windows and Mac. Open this page on your computer to install it."
          : release.status === "ready"
            ? `Lumi ${release.version}. Free and open source.`
            : "Free and open source. The first release is almost ready."}
      </p>
    </div>
  );
}

/** Lumi, glowing, asking to join. Its eyes follow the pointer, and Join and Not now really answer it. */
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
    <div className="relative flex flex-col items-center">
      <div ref={box} className="lumi-glow">
        <Mascot size={148} state={state} look={look} label="Lumi, a round glowing light with two eyes" />
      </div>
      <div aria-live="polite" className="relative mt-6 sm:absolute sm:left-[calc(100%+20px)] sm:top-2 sm:mt-0 sm:w-[244px]">
        <AnimatePresence mode="wait" initial={false}>
          <m.div key={answer} {...pop} className="glass edge relative rounded-2xl px-4 py-3.5 text-left">
            {answer === "asking" && (
              <>
                <p className="text-[12px] uppercase tracking-[0.12em] text-muted">Lumi asks</p>
                <p className="mt-1 text-[15.5px] leading-snug">Hey, can I join in?</p>
                <div className="mt-3 flex gap-1.5">
                  <button type="button" onClick={() => setAnswer("joined")} className="h-8 rounded-full bg-ink px-4 text-[13.5px] font-medium text-paper hover:bg-white">
                    Join
                  </button>
                  <button type="button" onClick={() => setAnswer("declined")} className="h-8 rounded-full border border-white/15 px-3.5 text-[13.5px] font-medium hover:bg-white/10">
                    Not now
                  </button>
                </div>
              </>
            )}
            {answer === "joined" && (
              <>
                <p className="text-[12px] uppercase tracking-[0.12em] text-muted">Lumi</p>
                <p className="mt-1 text-[15.5px] leading-snug">I'm in. Taking notes.</p>
                <button type="button" onClick={() => setAnswer("asking")} className="mt-2 text-[13px] text-muted underline underline-offset-4 hover:text-ink">
                  Start over
                </button>
              </>
            )}
            {answer === "declined" && (
              <>
                <p className="text-[12px] uppercase tracking-[0.12em] text-muted">Lumi</p>
                <p className="mt-1 text-[15.5px] leading-snug">No problem. I'll stay out.</p>
                <button type="button" onClick={() => setAnswer("asking")} className="mt-2 text-[13px] text-muted underline underline-offset-4 hover:text-ink">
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

/** Small glass notes that drift around Lumi: what it writes down during a call. */
function Floating() {
  const notes = [
    { k: "Decided · 10:12", t: "Launch moves to the 14th", c: "left-[7%] top-[16%] -rotate-3", d: 0 },
    { k: "Action · Friday", t: "Sam books the venue", c: "right-[5%] top-[52%] rotate-2", d: 1.2 },
    { k: "Hey Lumi", t: "How many fit in the hall?", c: "left-[9%] top-[62%] rotate-1", d: 2.1 },
  ];
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 hidden xl:block">
      {notes.map((n) => (
        <div key={n.k} className={cn("float glass edge absolute rounded-2xl px-4 py-3 text-left", n.c)} style={{ animationDelay: `${n.d}s` }}>
          <p className="text-[11.5px] uppercase tracking-[0.12em] text-muted">{n.k}</p>
          <p className="mt-1 text-[15px]">{n.t}</p>
        </div>
      ))}
    </div>
  );
}

const MARQUEE = ["Asks before it joins", "Takes the notes", "Answers when you say “Hey Lumi”", "Opens a whiteboard on your screen", "Recap before you leave", "Runs on your computer", "Free and open source"];

export function Hero() {
  const reduced = useReducedMotion();
  const fade = (delay: number) =>
    reduced ? {} : { initial: { opacity: 0, y: 18, filter: "blur(6px)" }, animate: { opacity: 1, y: 0, filter: "blur(0px)" }, transition: { duration: 0.9, delay, ease } };

  return (
    <>
      <section id="top" aria-labelledby="hero-title" className="grain relative overflow-hidden border-b border-line">
        <div aria-hidden className="spotlight breathe pointer-events-none absolute left-1/2 top-[-120px] h-[900px] w-[1300px] -translate-x-1/2" />
        <div className="frame relative">
          <Floating />
          <div className="relative z-10 flex flex-col items-center px-5 pb-24 pt-16 text-center sm:pb-28 sm:pt-20">
            <m.div {...fade(0)}>
              <AskingLumi />
            </m.div>
            <m.h1 {...fade(0.1)} id="hero-title" className="mt-12 max-w-[1000px] text-display text-ink text-balance">
              Lumi takes the notes. <em>You take part.</em>
            </m.h1>
            <m.p {...fade(0.18)} className="mt-7 max-w-[580px] text-[18px] leading-relaxed text-muted sm:text-[20px]">
              A small companion at the edge of your screen. It asks before it joins your call, then takes the notes, answers when
              you say “Hey Lumi” and shares a recap. Made for Windows and Mac. It all runs on your computer.
            </m.p>
            <m.div {...fade(0.26)} className="mt-10">
              <HeroCTA center />
            </m.div>
          </div>
        </div>
      </section>

      <div className="border-b border-line" aria-hidden>
        <div className="frame overflow-hidden py-5 [mask-image:linear-gradient(90deg,transparent,#000_12%,#000_88%,transparent)]">
          <div className="marquee">
            {[0, 1].map((k) => (
              <div key={k} className="flex shrink-0 items-center">
                {MARQUEE.map((t) => (
                  <span key={t} className="flex items-center gap-8 px-8 text-[16px] text-muted">
                    {t}
                    <span className="inline-block h-[6px] w-[6px] rounded-full bg-lilac shadow-[0_0_12px_rgba(214,204,255,0.9)]" />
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
