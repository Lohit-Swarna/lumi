import { AnimatePresence, m } from "motion/react";
import { Captions, MessageSquare, Mic, PhoneOff, Video } from "lucide-react";
import { useEffect, useState } from "react";
import { LogoMark } from "../components/Logo";
import { cn } from "../lib/cn";
import { useReducedMotion } from "../lib/useReducedMotion";

const LINES = [
  { who: "Priya", text: "The onboarding redesign is ready behind a flag." },
  { who: "Sam", text: "Migration script lands Thursday." },
  { who: "Lena", text: "Hey Nova, what's the latest stable version of Python?", addressed: true },
];

const ANSWER = [
  { t: "Python 3.15 is the latest stable release, shipped in October 2026\u00a0" },
  { cite: 1 },
  { t: ". Python 3.14 still receives bugfix releases\u00a0" },
  { cite: 2 },
  { t: "." },
] as const;

const SOURCES = [
  { n: 1, title: "Download Python", domain: "python.org" },
  { n: 2, title: "Status of Python versions", domain: "devguide.python.org" },
];

const PEOPLE = [
  { name: "Priya", initials: "PR", hue: 265 },
  { name: "Sam", initials: "SA", hue: 215 },
  { name: "Lena", initials: "LE", hue: 160 },
];

/* Timeline (in 700 ms ticks): lines 1..3, thinking, answer, sources, hold, restart. */
const STEPS = 15;

function Avatar({ initials, hue, size = 44 }: { initials: string; hue: number; size?: number }) {
  return (
    <span
      className="inline-flex items-center justify-center rounded-full font-medium text-fg"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.32,
        background: `color-mix(in oklab, hsl(${hue} 60% 60%) 22%, var(--mm-surface-3))`,
        boxShadow: `inset 0 0 0 1px color-mix(in oklab, hsl(${hue} 60% 60%) 30%, transparent)`,
      }}
      aria-hidden
    >
      {initials}
    </span>
  );
}

export function Waveform({ active, bars = 5, className }: { active: boolean; bars?: number; className?: string }) {
  const reduced = useReducedMotion();
  return (
    <span className={cn("inline-flex h-4 items-center gap-[3px]", className)} aria-hidden>
      {Array.from({ length: bars }, (_, i) => (
        <m.span
          key={i}
          className="w-[3px] rounded-full bg-violet"
          initial={false}
          animate={
            active && !reduced
              ? { height: ["30%", "100%", "45%", "80%", "30%"] }
              : { height: active ? `${40 + ((i * 23) % 60)}%` : "25%" }
          }
          transition={active && !reduced ? { duration: 1.1, repeat: Infinity, delay: i * 0.12, ease: "easeInOut" } : { duration: 0.2 }}
          style={{ opacity: active ? 1 : 0.4 }}
        />
      ))}
    </span>
  );
}

export function HeroVisual() {
  const reduced = useReducedMotion();
  const [step, setStep] = useState(reduced ? STEPS - 3 : 0);

  useEffect(() => {
    if (reduced) {
      setStep(STEPS - 3);
      return;
    }
    // pause the loop while the tab is hidden
    let id: number | undefined;
    const start = () => {
      window.clearInterval(id);
      id = window.setInterval(() => setStep((s) => (s + 1) % STEPS), 700);
    };
    const onVis = () => (document.hidden ? window.clearInterval(id) : start());
    start();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [reduced]);

  const visibleLines = Math.min(LINES.length, Math.max(0, step));
  const thinking = step >= 4 && step < 6;
  const answering = step >= 6;
  const showSources = step >= 8;
  const speaker = step >= 6 && step < 11 ? "Nova" : step >= 1 && step <= 3 ? LINES[step - 1]!.who : null;

  return (
    <div
      className="card relative overflow-hidden text-left shadow-[var(--mm-shadow)]"
      role="img"
      aria-label="Illustration: a video call where a participant asks Nova for the latest Python version, and Nova answers in a side panel with two numbered sources."
    >
      {/* window bar */}
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex gap-1.5" aria-hidden>
            <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
            <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
            <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
          </span>
          <span className="truncate text-[12.5px] text-muted">Weekly product sync</span>
        </div>
        <div className="flex items-center gap-2 text-[11.5px] text-muted">
          <span className="hidden items-center gap-1.5 rounded-sm border border-line px-1.5 py-0.5 sm:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-bad animate-pulse-soft" />
            Transcribing
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-sm border border-violet/25 bg-violet-soft px-1.5 py-0.5 text-violet">
            AI assistant present
          </span>
        </div>
      </div>

      <div className="grid md:grid-cols-[1.45fr_1fr]">
        {/* call stage */}
        <div className="dot-grid hidden border-r border-line p-4 md:block">
          <div className="grid grid-cols-2 gap-3">
            {PEOPLE.map((p) => (
              <div
                key={p.name}
                className={cn(
                  "relative flex aspect-[16/10] items-center justify-center rounded-md border bg-surface-2 transition-[border-color,box-shadow] duration-300",
                  speaker === p.name ? "border-violet/60 shadow-[0_0_0_3px_var(--mm-violet-soft)]" : "border-line",
                )}
              >
                <Avatar initials={p.initials} hue={p.hue} />
                <span className="absolute bottom-2 left-2 rounded-sm bg-bg/70 px-1.5 py-0.5 text-[11px] text-fg">{p.name}</span>
              </div>
            ))}
            <div
              className={cn(
                "relative flex aspect-[16/10] flex-col items-center justify-center gap-3 rounded-md border bg-surface-2 transition-[border-color,box-shadow] duration-300",
                speaker === "Nova" ? "border-violet/60 shadow-[0_0_0_3px_var(--mm-violet-soft)]" : "border-line",
              )}
            >
              <LogoMark size={40} />
              <Waveform active={speaker === "Nova"} />
              <span className="absolute bottom-2 left-2 rounded-sm bg-bg/70 px-1.5 py-0.5 text-[11px] text-fg">
                Nova <span className="text-muted">(AI)</span>
              </span>
            </div>
          </div>
          <div className="mt-4 flex items-center justify-center gap-2" aria-hidden>
            {[Mic, Video, Captions, MessageSquare].map((Icon, i) => (
              <span key={i} className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-line bg-surface-1 text-muted">
                <Icon size={14} strokeWidth={1.75} />
              </span>
            ))}
            <span className="inline-flex h-8 w-10 items-center justify-center rounded-full bg-bad/90 text-white">
              <PhoneOff size={14} strokeWidth={1.75} />
            </span>
          </div>
        </div>

        {/* assistant panel */}
        <div className="flex min-h-[380px] flex-col bg-surface-1">
          <div className="flex items-center gap-4 border-b border-line px-4 text-[12.5px]">
            <span className="border-b border-fg py-2.5 text-fg">Transcript</span>
            <span className="py-2.5 text-muted">Answers</span>
            <span className="py-2.5 text-muted">Minutes</span>
          </div>
          <div className="flex flex-1 flex-col gap-3 p-4">
            <AnimatePresence initial={false}>
              {LINES.slice(0, visibleLines).map((l) => (
                <m.div
                  key={l.who + l.text}
                  initial={reduced ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                  className="text-[13px] leading-snug"
                >
                  <span className="mr-2 font-medium text-fg">{l.who}</span>
                  <span className={l.addressed ? "text-fg" : "text-muted"}>
                    {l.addressed ? (
                      <>
                        <mark className="rounded-[3px] bg-violet-soft px-0.5 text-violet">Hey Nova</mark>
                        {l.text.slice("Hey Nova".length)}
                      </>
                    ) : (
                      l.text
                    )}
                  </span>
                </m.div>
              ))}
            </AnimatePresence>

            <AnimatePresence>
              {(thinking || answering) && (
                <m.div
                  key="answer"
                  initial={reduced ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                  className="mt-1 rounded-md border border-line bg-surface-2 p-3.5"
                >
                  <div className="flex items-center justify-between text-[11.5px] text-muted">
                    <span className="flex items-center gap-2 font-medium text-fg">
                      <LogoMark size={16} /> Nova
                    </span>
                    <span className="font-mono">{answering ? "2.4 s · 2 sources" : "searching"}</span>
                  </div>
                  {thinking ? (
                    <div className="mt-3 space-y-2" aria-hidden>
                      <div className="h-2 w-11/12 rounded-full bg-surface-3 animate-pulse-soft" />
                      <div className="h-2 w-8/12 rounded-full bg-surface-3 animate-pulse-soft" />
                    </div>
                  ) : (
                    <p className="mt-2.5 text-[13px] leading-relaxed text-fg">
                      {ANSWER.map((p, i) =>
                        "cite" in p ? (
                          <sup key={i} className="mx-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-[4px] bg-violet-soft px-1 font-mono text-[10px] text-violet">
                            {p.cite}
                          </sup>
                        ) : (
                          <span key={i}>{p.t}</span>
                        ),
                      )}
                    </p>
                  )}
                  {showSources && (
                    <m.ol
                      initial={reduced ? false : { opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.4 }}
                      className="mt-3 space-y-1.5 border-t border-line pt-3"
                    >
                      {SOURCES.map((s) => (
                        <li key={s.n} className="flex items-center gap-2 text-[12px]">
                          <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border border-line font-mono text-[10px] text-muted">
                            {s.n}
                          </span>
                          <span className="truncate text-fg">{s.title}</span>
                          <span className="ml-auto shrink-0 text-faint">{s.domain}</span>
                        </li>
                      ))}
                    </m.ol>
                  )}
                </m.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}
