import { CalendarCheck, Check, Clock, Moon, UserRound } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AskButtons, Bubble } from "../components/Bubble";
import { Mascot, type MascotState } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { cn } from "../lib/cn";
import { useReducedMotion } from "../lib/useReducedMotion";
import { JOIN_WAYS, LEVELS, type JoinPolicy } from "./permissions";

const ease = [0.22, 1, 0.36, 1] as const;

type AskAnswer = "join" | "decline" | null;

function mascotState(level: JoinPolicy, answer: AskAnswer): MascotState {
  if (level === "never") return "paused";
  if (level === "ask") return answer === "join" ? "listening" : answer === "decline" ? "idle" : "asking";
  return "listening";
}

function Preview({ level }: { level: JoinPolicy }) {
  const reduced = useReducedMotion();
  const [answer, setAnswer] = useState<AskAnswer>(null);
  useEffect(() => setAnswer(null), [level]);
  const anim = reduced
    ? { initial: false as const }
    : {
        initial: { opacity: 0, y: 8, scale: 0.98 },
        animate: { opacity: 1, y: 0, scale: 1 },
        exit: { opacity: 0, y: 4, transition: { duration: 0.15 } },
        transition: { duration: 0.3, ease },
      };

  let bubble: ReactNode;
  if (level === "ask") {
    bubble =
      answer === null ? (
        <Bubble tail="right" className="w-[200px] p-3.5 sm:w-[236px]">
          <p className="text-[14px] font-medium tracking-[-0.01em] text-fg">Hey, can I join in?</p>
          <p className="mt-1 text-[11.5px] text-muted">Weekly launch sync · Google Meet</p>
          <p className="mt-1 text-[11px] leading-snug text-faint">Make sure everyone's OK with being transcribed.</p>
          <div className="mt-3">
            <AskButtons size="sm" onJoin={() => setAnswer("join")} onDecline={() => setAnswer("decline")} />
          </div>
        </Bubble>
      ) : answer === "join" ? (
        <Bubble tail="right" className="w-[200px] px-3.5 py-3 sm:w-[236px]">
          <p className="text-[13px] font-medium text-fg">Thanks. I'm in and taking notes.</p>
          <button type="button" onClick={() => setAnswer(null)} className="mt-1.5 text-[11.5px] text-muted underline-offset-4 hover:text-fg hover:underline">
            Show the question again
          </button>
        </Bubble>
      ) : (
        <Bubble tail="right" className="w-[200px] px-3.5 py-3 sm:w-[236px]">
          <p className="text-[13px] font-medium text-fg">Okay, I'll sit this one out.</p>
          <button type="button" onClick={() => setAnswer(null)} className="mt-1.5 text-[11.5px] text-muted underline-offset-4 hover:text-fg hover:underline">
            Show the question again
          </button>
        </Bubble>
      );
  } else if (level === "auto") {
    bubble = (
      <Bubble tail="right" className="w-[200px] p-3.5 sm:w-[236px]">
        <p className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
          <Check size={14} strokeWidth={2} className="text-ok" /> Joined Weekly launch sync
        </p>
        <p className="mt-1 text-[11.5px] text-muted">I said hello in the chat and I'm taking notes.</p>
        <span className="mt-3 inline-flex h-7 items-center rounded-sm border border-line px-2.5 text-[12px] text-muted">Leave</span>
      </Bubble>
    );
  } else if (level === "calendar") {
    bubble = (
      <Bubble tail="right" className="w-[200px] p-2 sm:w-[236px]">
        <ul className="space-y-1">
          <li className="rounded-md bg-surface-2 px-2.5 py-2">
            <div className="flex items-center justify-between gap-2 text-[12.5px]">
              <span className="font-medium text-fg">Design review</span>
              <span className="font-mono text-[11px] text-faint">10:00</span>
            </div>
            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-ok">
              <CalendarCheck size={12} strokeWidth={2} /> On your calendar · joined
            </div>
          </li>
          <li className="rounded-md px-2.5 py-2">
            <div className="flex items-center justify-between gap-2 text-[12.5px]">
              <span className="font-medium text-fg">Quick call with Sam</span>
              <span className="font-mono text-[11px] text-faint">11:20</span>
            </div>
            <div className="mt-1 text-[11px] text-violet">Not on your calendar · asking first</div>
          </li>
        </ul>
      </Bubble>
    );
  } else if (level === "quiet") {
    bubble = (
      <Bubble tail="right" className="w-[200px] px-3.5 py-3 sm:w-[236px]">
        <p className="text-[13px] font-medium text-fg">Listening quietly</p>
        <p className="mt-1 text-[11.5px] leading-relaxed text-muted">Notes only. I won't post or speak in the meeting; answers stay on your screen.</p>
      </Bubble>
    );
  } else {
    bubble = (
      <Bubble tail="right" className="w-[200px] px-3.5 py-3 sm:w-[236px]">
        <p className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
          <Moon size={13} strokeWidth={2} className="text-muted" /> Paused
        </p>
        <p className="mt-1 text-[11.5px] text-muted">I won't join any meetings.</p>
        <span className="mt-3 inline-flex h-7 items-center rounded-sm border border-line px-2.5 text-[12px] text-muted">Wake me up</span>
      </Bubble>
    );
  }

  return (
    <div className="relative flex min-h-[300px] items-center justify-center overflow-hidden px-5 py-10 sm:min-h-[340px]">
      <div aria-hidden className="dot-grid absolute inset-0 opacity-70" />
      <div className="relative flex items-center gap-3 sm:gap-4">
        <AnimatePresence mode="wait">
          <m.div key={`${level}-${answer}`} {...anim}>
            {bubble}
          </m.div>
        </AnimatePresence>
        <div className="relative">
          <Mascot size={64} state={mascotState(level, answer)} className="sm:h-[84px] sm:w-[84px]" />
          {level === "calendar" && (
            <span className="absolute -right-0.5 bottom-2 inline-flex h-6 w-6 items-center justify-center rounded-full border border-line-strong bg-surface-1 text-ok shadow-[var(--mm-shadow)]">
              <CalendarCheck size={12} strokeWidth={2} />
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

const APP_RULES = [
  { app: "Google Meet", rule: "Always ask" },
  { app: "Microsoft Teams", rule: "Join quietly" },
  { app: "Zoom", rule: "Join without asking" },
  { app: "Everything else", rule: "Never join" },
];

export function Permissions() {
  const [level, setLevel] = useState<JoinPolicy>("ask");
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = LEVELS.find((l) => l.id === level)!;

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const delta = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    let next = i + delta;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = LEVELS.length - 1;
    if (next === i) return;
    e.preventDefault();
    next = (next + LEVELS.length) % LEVELS.length;
    setLevel(LEVELS[next]!.id);
    refs.current[next]?.focus();
  };

  return (
    <Section id="permissions" className="border-t border-line">
      <SectionHeader id="permissions" eyebrow="You decide" title="Lumi joins on your terms.">
        Pick how forward Lumi should be. Change it any time from the menu bar, or set a different rule for each app.
      </SectionHeader>

      <Reveal className="mt-14 grid grid-cols-[minmax(0,1fr)] overflow-hidden rounded-lg border border-line lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div
          role="radiogroup"
          aria-label="Join permission level"
          className="flex flex-col gap-1.5 border-b border-line bg-bg p-2 lg:border-b-0 lg:border-r"
        >
          {LEVELS.map((l, i) => {
            const active = l.id === level;
            return (
              <button
                key={l.id}
                ref={(el) => {
                  refs.current[i] = el;
                }}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                onClick={() => setLevel(l.id)}
                onKeyDown={(e) => onKey(e, i)}
                data-level={l.id}
                className={cn(
                  "group flex w-full items-start gap-3.5 rounded-md border px-4 py-3.5 text-left transition-[background-color,border-color] duration-200",
                  active ? "border-line-strong bg-surface-2" : "border-transparent hover:bg-surface-1",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "mt-[3px] inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors duration-200",
                    active ? "border-violet bg-violet" : "border-line-strong",
                  )}
                >
                  {active && <span className="h-1.5 w-1.5 rounded-full bg-bg" />}
                </span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={cn("text-[15px] font-medium tracking-[-0.01em]", active ? "text-fg" : "text-fg/85")}>{l.title}</span>
                    {l.tag && (
                      <span className="rounded-[4px] border border-line px-1.5 py-px text-[10.5px] font-medium text-muted">{l.tag}</span>
                    )}
                  </span>
                  <span className="mt-1 block text-[13.5px] leading-relaxed text-muted">{l.short}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col bg-surface-1">
          <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3 text-[12.5px]">
            <span className="font-medium text-fg">{current.title}</span>
            <span className="text-faint">Preview</span>
          </div>
          <div className="flex-1">
            <Preview level={level} />
          </div>
          <p aria-live="polite" className="border-t border-line px-5 py-4 text-[13.5px] leading-relaxed text-muted">
            {current.preview}
          </p>
        </div>
      </Reveal>

      <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Reveal className="card p-6">
          <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-fg">How Lumi joins</h3>
          <p className="mt-1.5 text-[14px] leading-relaxed text-muted">
            Automatic by default: as a visible participant when the meeting app allows it, with its own name and a hello in
            the chat. Otherwise it listens on your computer, where nobody else sees it.
          </p>
          <ul className="mt-5 divide-y divide-line rounded-md border border-line">
            {JOIN_WAYS.map((w) => (
              <li key={w.app} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[13px]">
                <span className="text-fg">{w.app}</span>
                <span className="flex items-center gap-1.5 text-muted">
                  {w.how.startsWith("Joins") && <UserRound size={12} strokeWidth={1.75} className="text-violet" aria-hidden />}
                  {w.how}
                </span>
              </li>
            ))}
          </ul>
        </Reveal>
        <Reveal className="card p-6" delay={0.05}>
          <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-fg">A rule for each app</h3>
          <p className="mt-1.5 text-[14px] leading-relaxed text-muted">Ask for work calls, stay out of everything else. Each app can follow its own level.</p>
          <ul className="mt-5 divide-y divide-line rounded-md border border-line">
            {APP_RULES.map((r) => (
              <li key={r.app} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[13px]">
                <span className="text-fg">{r.app}</span>
                <span className="text-muted">{r.rule}</span>
              </li>
            ))}
          </ul>
        </Reveal>
        <Reveal className="card p-6 md:col-span-2 lg:col-span-1" delay={0.1}>
          <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-fg">Need a break? Pause it.</h3>
          <p className="mt-1.5 text-[14px] leading-relaxed text-muted">
            Pause Lumi for an hour or until tomorrow, and it wakes up by itself. While paused, it doesn't listen and
            doesn't ask.
          </p>
          <div className="mt-5 rounded-md border border-line px-4 py-4">
            <div className="flex items-center gap-3.5">
              <Mascot size={44} state="paused" />
              <div>
                <p className="text-[14px] font-medium text-fg">Paused until tomorrow.</p>
                <p className="text-[12.5px] text-muted">I'll be back at 9:00.</p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-1.5 border-t border-line pt-4">
              {["For 1 hour", "Until tomorrow", "Until I turn it back on"].map((p) => (
                <span key={p} className="inline-flex h-7 items-center gap-1.5 rounded-sm border border-line bg-surface-2 px-2.5 text-[12px] text-muted">
                  <Clock size={12} strokeWidth={1.75} />
                  {p}
                </span>
              ))}
            </div>
          </div>
        </Reveal>
      </div>
    </Section>
  );
}
