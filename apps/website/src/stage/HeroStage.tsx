import { Check, Globe, Mic, MonitorUp, PhoneOff, Video } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { Mascot, type MascotState } from "../components/Mascot";
import { cn } from "../lib/cn";
import { useReducedMotion } from "../lib/useReducedMotion";
import { useTimeline } from "./useTimeline";

/*
 * The product, playing. One meeting, start to finish: Lumi asks, joins, writes the notes, opens a whiteboard
 * when someone says "Hey Lumi", answers a question and shares the recap. Every frame is drawn in code.
 */

// step: 0 ask · 1 joined · 2 note 1 · 3 note 2 · 4 "start a whiteboard" · 5 board fills · 6 question · 7 answer · 8 recap
const LENGTHS = [2600, 1400, 1700, 1700, 1900, 3800, 1900, 2600, 3600];
const CHAPTERS = [
  { label: "Asks first", from: 0 },
  { label: "Takes notes", from: 1 },
  { label: "Whiteboard", from: 4 },
  { label: "Answers", from: 6 },
  { label: "Recap", from: 8 },
];

const PEOPLE = [
  { name: "Priya", initials: "PR", g: "from-[#3b2d6b] to-[#1b1730]" },
  { name: "Sam", initials: "SA", g: "from-[#20385e] to-[#141a2a]" },
  { name: "Lena", initials: "LE", g: "from-[#1f4a3c] to-[#13211c]" },
  { name: "You", initials: "YO", g: "from-[#4b3424] to-[#1d1510]" },
];

const ease = [0.22, 1, 0.36, 1] as const;

function Tile({ p, speaking }: { p: (typeof PEOPLE)[number]; speaking: boolean }) {
  return (
    <div className={cn("relative flex items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br transition-shadow duration-300", p.g, speaking && "speaking")}>
      <span className="flex h-[30%] max-h-14 min-h-8 aspect-square items-center justify-center rounded-full bg-white/10 text-[13px] font-medium text-white/85 backdrop-blur">
        {p.initials}
      </span>
      <span className="absolute bottom-1.5 left-2 text-[11px] text-white/80">{p.name}</span>
      {speaking && (
        <span className="absolute right-2 top-2 flex h-3 items-end gap-[2px]" aria-hidden>
          {[0, 1, 2].map((i) => (
            <span key={i} className="w-[3px] animate-[pulse-soft_0.9s_ease-in-out_infinite] rounded-full bg-lilac" style={{ height: `${6 + i * 3}px`, animationDelay: `${i * 0.15}s` }} />
          ))}
        </span>
      )}
    </div>
  );
}

const BOARD = [
  { t: "Team offsite in May", x: 36, y: 38, c: "var(--note-violet)", at: 5 },
  { t: "Lisbon or Porto?", x: 6, y: 10, c: "var(--note)", at: 5 },
  { t: "Budget: 40 people", x: 66, y: 12, c: "var(--note-amber)", at: 5 },
  { t: "Book venue by Friday", x: 8, y: 70, c: "var(--note-green)", at: 5 },
  { t: "Workshop on day two", x: 64, y: 70, c: "var(--note)", at: 5 },
];

function Whiteboard({ on }: { on: boolean }) {
  return (
    <div className={cn("absolute inset-0 overflow-hidden rounded-xl bg-[var(--board)]", on && "wb-on")}
      style={{ backgroundImage: "radial-gradient(rgb(var(--fx) / 0.1) 1px, transparent 1px)", backgroundSize: "16px 16px" }}>
      <div className="flex h-8 items-center gap-2 border-b border-fx/[0.07] bg-[var(--board)]/80 px-3 text-[11.5px] text-muted">
        <span className="font-medium text-ink">Whiteboard</span> · Offsite planning
        <span className="ml-auto flex items-center gap-1.5"><Mascot size={12} state="listening" /> <span className="hidden sm:inline">Lumi is adding notes</span></span>
      </div>
      <svg className="absolute inset-0 top-8 hidden h-[calc(100%-2rem)] w-full sm:block" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        {[[1, 0], [2, 0], [0, 3], [0, 4]].map(([a, b], i) => (
          <line key={i} className="wb-line" x1={BOARD[a!]!.x + 12} y1={BOARD[a!]!.y + 8} x2={BOARD[b!]!.x + 12} y2={BOARD[b!]!.y + 8}
            stroke="rgba(214,204,255,0.35)" strokeWidth="0.4" vectorEffect="non-scaling-stroke" style={{ transitionDelay: `${900 + i * 300}ms` }} />
        ))}
      </svg>
      {/* On a phone the notes sit in a tidy grid; from tablets up they're spread across the board. */}
      <div className="absolute inset-0 top-8 grid grid-cols-2 content-center items-center gap-2 p-3 sm:block sm:p-0">
        {BOARD.map((n, i) => (
          <span key={n.t} className="wb-note static rounded-lg text-center first:col-span-2 first:justify-self-center sm:absolute sm:text-left border border-fx/10 px-2.5 py-1.5 text-[11.5px] font-medium shadow-[0_12px_30px_-14px_rgba(0,0,0,0.9)] sm:text-[12.5px]"
            style={{ left: `${n.x}%`, top: `${n.y}%`, background: n.c, transitionDelay: `${200 + i * 380}ms` }}>
            {n.t}
          </span>
        ))}
      </div>
    </div>
  );
}

function NotesPanel({ step }: { step: number }) {
  const items = [
    { at: 2, k: "Decided", t: "Launch moves to the 14th" },
    { at: 3, k: "Action", t: "Sam books the venue · Fri" },
    { at: 5, k: "Whiteboard", t: "Offsite plan, 5 notes" },
  ];
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-fx/[0.07] px-3.5 py-2.5">
        <Mascot size={14} state={step === 0 ? "asking" : step >= 8 ? "idle" : "listening"} />
        <span className="text-[12px] font-medium">Lumi</span>
        <span className="ml-auto text-[11px] text-muted">{step === 0 ? "Not in the call" : "Notes · live"}</span>
      </div>
      <div className="flex-1 space-y-2 overflow-hidden p-3">
        {step === 0 && <p className="pt-6 text-center text-[11.5px] leading-relaxed text-muted">Lumi waits until you say yes.</p>}
        <AnimatePresence initial={false}>
          {items.filter((i) => step >= i.at).map((i) => (
            <m.div key={i.t} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease }} className="rounded-lg border border-fx/[0.07] bg-fx/[0.03] px-2.5 py-2">
              <p className="text-[10px] uppercase tracking-[0.12em] text-muted">{i.k}</p>
              <p className="mt-0.5 flex items-start gap-1.5 text-[12px] leading-snug">
                {i.k === "Action" && <Check size={12} className="mt-[2px] shrink-0 text-lilac" />} {i.t}
              </p>
            </m.div>
          ))}
          {step >= 7 && (
            <m.div key="answer" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease }} className="rounded-lg border border-lilac/25 bg-lilac/[0.08] px-2.5 py-2">
              <p className="text-[10px] uppercase tracking-[0.12em] text-lilac/80">Answer</p>
              <p className="mt-0.5 text-[12px]">The hall fits 120 people.</p>
              <p className="mt-1 flex items-center gap-1 text-[10.5px] text-muted"><Globe size={10} /> venue website</p>
            </m.div>
          )}
          {step >= 8 && (
            <m.div key="recap" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease }} className="rounded-lg bg-ink px-2.5 py-2 text-paper">
              <p className="text-[10px] uppercase tracking-[0.12em] text-paper/60">Recap · sent to the chat</p>
              <p className="mt-0.5 text-[12px] font-medium">3 decisions · 4 actions, all with owners</p>
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

export function HeroStage() {
  const reduced = useReducedMotion();
  const { ref, step, setStep } = useTimeline(LENGTHS, reduced);
  const caption =
    step === 4 || step === 5 ? { who: "Priya", text: "Hey Lumi, start a whiteboard." } : step === 6 || step === 7 ? { who: "Sam", text: "Hey Lumi, how many fit in the hall?" } : step === 2 || step === 3 ? { who: "Lena", text: "Let's move the launch to the 14th." } : null;
  const speaker = caption?.who ?? null;
  const lumi: MascotState = step === 0 ? "asking" : step === 7 ? "speaking" : step >= 8 ? "idle" : step === 5 ? "thinking" : "listening";
  const chapter = CHAPTERS.reduce((acc, c, i) => (step >= c.from ? i : acc), 0);

  return (
    <div ref={ref} className="relative mx-auto w-full max-w-[1120px]">
      <div className="frame-light">
        <div className="overflow-hidden rounded-[21px] bg-[var(--panel)]">
          {/* window bar */}
          <div className="flex h-10 items-center gap-3 border-b border-fx/[0.07] px-4">
            <span className="flex gap-1.5" aria-hidden>
              <span className="h-2.5 w-2.5 rounded-full bg-fx/15" />
              <span className="h-2.5 w-2.5 rounded-full bg-fx/15" />
              <span className="h-2.5 w-2.5 rounded-full bg-fx/15" />
            </span>
            <span className="truncate text-[12.5px] text-muted">
              <span className="text-ink">Weekly launch sync</span> · Google Meet
            </span>
            <AnimatePresence>
              {step >= 1 && (
                <m.span initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="ml-auto flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-fx/10 bg-fx/[0.05] px-2 py-0.5 text-[11px]">
                  <span className="h-1.5 w-1.5 rounded-full bg-mint shadow-[0_0_8px_rgba(143,227,184,0.9)]" /> Lumi joined
                </m.span>
              )}
            </AnimatePresence>
          </div>

          <div className="grid aspect-[16/10] grid-cols-1 sm:aspect-[16/9] sm:grid-cols-[1fr_250px]">
            {/* call */}
            <div className="relative flex flex-col gap-2 p-2.5 sm:p-3">
              <div className="relative grid flex-1 grid-cols-2 gap-2">
                {PEOPLE.map((p) => (
                  <Tile key={p.name} p={p} speaking={speaker === p.name} />
                ))}
                <AnimatePresence>
                  {step >= 5 && step <= 6 && (
                    <m.div initial={{ opacity: 0, y: 24, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12 }} transition={{ duration: 0.5, ease }} className="absolute inset-0">
                      <Whiteboard on />
                    </m.div>
                  )}
                </AnimatePresence>
              </div>
              {/* captions + controls */}
              <div className="flex h-9 items-center gap-2">
                <Mascot size={26} state={lumi} className="shrink-0 sm:hidden" />
                <div className="min-w-0 flex-1">
                  {step === 0 && (
                    <p className="caption-in flex items-center gap-2 text-[12px] sm:hidden">
                      <span className="truncate">Hey, can I join in?</span>
                      <span className="shrink-0 rounded-full bg-ink px-2.5 py-0.5 text-paper">Join</span>
                      <span className="shrink-0 rounded-full border border-fx/15 px-2 py-0.5">Not now</span>
                    </p>
                  )}
                  {step === 7 && (
                    <p className="caption-in truncate text-[12px] sm:hidden">
                      <span className="text-muted">Lumi:</span> The hall fits 120 people.
                    </p>
                  )}
                  {caption && (
                    <p key={caption.text} className={cn("caption-in truncate text-[12px] sm:text-[12.5px]", step === 7 && "hidden sm:block")}>
                      <span className="text-muted">{caption.who}:</span> {caption.text}
                    </p>
                  )}
                </div>
                <span className="hidden items-center gap-1.5 sm:flex" aria-hidden>
                  {[Mic, Video, MonitorUp].map((I, i) => (
                    <span key={i} className="flex h-7 w-7 items-center justify-center rounded-full bg-fx/[0.06]"><I size={13} className="text-ink/70" /></span>
                  ))}
                  <span className="flex h-7 w-9 items-center justify-center rounded-full bg-[#e5484d]/80 text-white"><PhoneOff size={13} /></span>
                </span>
              </div>
            </div>
            {/* Lumi's panel */}
            <div className="hidden border-l border-fx/[0.07] bg-fx/[0.015] sm:block">
              <NotesPanel step={step} />
            </div>
          </div>
        </div>
      </div>

      {/* Lumi at the edge of the screen */}
      <div className="absolute -right-1 bottom-[72px] z-10 hidden items-end gap-3 sm:flex sm:-right-8 sm:bottom-14 lg:-right-14" aria-hidden>
        <AnimatePresence mode="wait">
          {step === 0 && (
            <m.div key="ask" initial={{ opacity: 0, y: 8, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: 0.35, ease }} className="glass edge relative mb-8 rounded-2xl px-3.5 py-3 text-left">
              <p className="text-[13.5px]">Hey, can I join in?</p>
              <div className="mt-2 flex gap-1.5 text-[12px]">
                <span className={cn("rounded-full px-3 py-1 transition-colors", "bg-ink text-paper")}>Join</span>
                <span className="rounded-full border border-fx/15 px-2.5 py-1">Not now</span>
              </div>
            </m.div>
          )}
          {step === 7 && (
            <m.div key="say" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.3, ease }} className="glass edge relative mb-8 rounded-2xl px-3.5 py-2.5 text-[13.5px]">
              120 people.
            </m.div>
          )}
        </AnimatePresence>
        <div className="lumi-glow">
          <Mascot size={78} state={lumi} className="h-[52px] w-[52px] sm:h-[78px] sm:w-[78px]" />
        </div>
      </div>

      {/* chapters */}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-1.5" role="group" aria-label="Scenes in this meeting">
        {CHAPTERS.map((c, i) => (
          <button
            key={c.label}
            type="button"
            onClick={() => setStep(c.from)}
            aria-pressed={i === chapter}
            className={cn("relative overflow-hidden rounded-full px-3.5 py-1.5 text-[13px] transition-colors", i === chapter ? "bg-fx/[0.08] text-ink" : "text-muted hover:text-ink")}
          >
            {c.label}
          </button>
        ))}
      </div>
    </div>
  );
}
