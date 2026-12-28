import { AnimatePresence, m } from "motion/react";
import { Globe, Mic, PhoneOff, Square, Video } from "lucide-react";
import { Avatar, PEOPLE } from "../components/Avatar";
import { Mascot } from "../components/Mascot";
import { cn } from "../lib/cn";
import { useSequence } from "../lib/useSequence";

/*
 * A meeting with Lumi in it. People talk (captions), and Lumi's panel fills up as they do: a decision,
 * two action items, then a "Hey Lumi" question answered with a source. Then it starts again.
 */
const LINES = [
  { who: "Priya", text: "So we're going with Lisbon for the offsite, second week of May?" },
  { who: "Sam", text: "Yes. I'll book the venue by Friday." },
  { who: "Lena", text: "And I'll send round a draft agenda on Wednesday." },
  { who: "Priya", text: "Hey Lumi, how many people fit in the main hall?" },
  { who: "Lumi", text: "The main hall seats 120 people. The source is in the chat." },
];
const DURATIONS = [2600, 2400, 2600, 2200, 4200];
const STILL = 4;
const ease = [0.22, 1, 0.36, 1] as const;
const SPEAKER: Record<string, number> = { Priya: 0, Sam: 1, Lena: 2 };

function Tile({ i, speaking }: { i: number; speaking: boolean }) {
  const p = PEOPLE[i]!;
  return (
    <div
      className={cn(
        "relative flex items-center justify-center rounded-lg border bg-surface-2 transition-[border-color,box-shadow] duration-300",
        speaking ? "border-violet/70 shadow-[0_0_0_1px_var(--mm-violet)]" : "border-line",
      )}
    >
      <Avatar initials={p.initials} hue={p.hue} size={44} />
      <span className="absolute bottom-2 left-2 rounded-[5px] bg-bg/70 px-1.5 py-0.5 text-[11px] text-fg backdrop-blur">{p.name}</span>
    </div>
  );
}

function Row({ show, children, delay = 0 }: { show: boolean; children: React.ReactNode; delay?: number }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <m.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, transition: { duration: 0.2 } }}
          transition={{ duration: 0.35, delay, ease }}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
}

export function ProductShot() {
  const { ref, step } = useSequence<HTMLDivElement>(DURATIONS, STILL);
  const line = LINES[step]!;
  const lumiState = step === 3 ? "thinking" : step === 4 ? "speaking" : "listening";

  return (
    <div className="relative">
      <div aria-hidden className="shot-glow pointer-events-none absolute inset-x-[10%] -top-16 h-56 -z-10" />
      <div
        ref={ref}
        role="img"
        aria-label="Illustration: a Google Meet call with Priya, Sam, Lena and Lumi. As they talk, Lumi's notes fill in: the offsite is in Lisbon in the second week of May, Sam books the venue by Friday, Lena sends the agenda on Wednesday. Priya asks Lumi how many people fit in the main hall, and Lumi answers 120, with a source."
        className="overflow-hidden rounded-2xl border border-line-strong bg-surface-1 shadow-[0_40px_120px_-40px_rgba(124,92,240,0.45),var(--mm-shadow)]"
      >
        {/* title bar */}
        <div className="flex h-11 items-center gap-3 border-b border-line px-4">
          <span className="flex gap-1.5" aria-hidden>
            <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
            <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
            <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
          </span>
          <span className="truncate text-[12.5px] text-muted">
            <span className="text-fg">Weekly launch sync</span> · Google Meet
          </span>
          <span className="ml-auto hidden items-center gap-2 rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[11.5px] text-muted sm:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-ok" /> Lumi is taking notes
          </span>
        </div>

        <div className="grid md:grid-cols-[1.45fr_1fr]">
          {/* the call */}
          <div className="flex flex-col gap-3 p-3 sm:p-4">
            <div className="grid aspect-[16/10] grid-cols-2 grid-rows-2 gap-2.5">
              <Tile i={0} speaking={SPEAKER[line.who] === 0} />
              <Tile i={1} speaking={SPEAKER[line.who] === 1} />
              <Tile i={2} speaking={SPEAKER[line.who] === 2} />
              <div
                className={cn(
                  "relative flex items-center justify-center overflow-hidden rounded-lg border bg-surface-2 transition-[border-color] duration-300",
                  line.who === "Lumi" ? "border-violet/70" : "border-line",
                )}
              >
                <div aria-hidden className="absolute inset-0 bg-[radial-gradient(closest-side,color-mix(in_oklab,var(--mm-violet)_22%,transparent),transparent)]" />
                <Mascot size={74} state={lumiState} className="lumi-small relative" />
                <span className="absolute bottom-2 left-2 rounded-[5px] bg-bg/70 px-1.5 py-0.5 text-[11px] text-fg backdrop-blur">Lumi</span>
              </div>
            </div>
            {/* captions */}
            <div className="flex min-h-[46px] items-center rounded-lg bg-bg/60 px-3.5 py-2.5 text-[13px] leading-snug">
              <AnimatePresence mode="wait" initial={false}>
                <m.p
                  key={step}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4, transition: { duration: 0.15 } }}
                  transition={{ duration: 0.25, ease }}
                  className="text-muted"
                >
                  <span className={cn("font-medium", line.who === "Lumi" ? "text-violet" : "text-fg")}>{line.who}:</span> {line.text}
                </m.p>
              </AnimatePresence>
            </div>
            <div className="hidden items-center justify-center gap-2 sm:flex" aria-hidden>
              {[Mic, Video].map((I, k) => (
                <span key={k} className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-line bg-surface-2 text-muted">
                  <I size={14} strokeWidth={1.75} />
                </span>
              ))}
              <span className="inline-flex h-8 w-11 items-center justify-center rounded-full bg-bad/90 text-white">
                <PhoneOff size={14} strokeWidth={1.75} />
              </span>
            </div>
          </div>

          {/* Lumi's panel */}
          <div className="border-t border-line bg-surface-1 md:border-l md:border-t-0">
            <div className="flex items-center gap-2 border-b border-line px-4 py-3">
              <Mascot size={20} glow={false} className="lumi-small" />
              <span className="text-[13px] font-medium text-fg">Lumi</span>
              <span className="ml-auto flex gap-3 text-[12px]">
                <span className="text-fg">Notes</span>
                <span className="text-faint">Ask</span>
                <span className="text-faint">Recap</span>
              </span>
            </div>
            <div className="min-h-[300px] space-y-4 p-4 text-left">
              <div>
                <p className="eyebrow">Decided</p>
                <Row show={step >= 0}>
                  <p className="mt-2 rounded-md border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg">
                    Offsite in Lisbon, second week of May
                  </p>
                </Row>
              </div>
              <div>
                <p className="eyebrow">Action items</p>
                <div className="mt-2 space-y-1.5">
                  <Row show={step >= 1}>
                    <p className="flex items-center gap-2 text-[13px] text-fg">
                      <Square size={14} strokeWidth={1.75} className="text-violet" />
                      <span>
                        <b className="font-medium">Sam</b> books the venue <span className="text-faint">· Fri</span>
                      </span>
                    </p>
                  </Row>
                  <Row show={step >= 2}>
                    <p className="flex items-center gap-2 text-[13px] text-fg">
                      <Square size={14} strokeWidth={1.75} className="text-violet" />
                      <span>
                        <b className="font-medium">Lena</b> sends the agenda <span className="text-faint">· Wed</span>
                      </span>
                    </p>
                  </Row>
                </div>
              </div>
              <Row show={step >= 3}>
                <div className="rounded-lg border border-line bg-surface-2 p-3">
                  <p className="text-[12px] text-faint">Priya asked</p>
                  <p className="mt-0.5 text-[13px] text-fg">How many people fit in the main hall?</p>
                  {step >= 4 ? (
                    <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }} className="mt-2.5 border-t border-line pt-2.5">
                      <p className="text-[13px] text-fg">
                        The main hall seats 120 people
                        <sup className="ml-0.5 rounded-[3px] bg-violet-soft px-1 text-[10px] text-violet">1</sup>
                      </p>
                      <p className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-faint">
                        <Globe size={11} strokeWidth={1.75} /> 1 · venue website
                      </p>
                    </m.div>
                  ) : (
                    <p className="mt-2 flex items-center gap-1.5 text-[12px] text-faint">
                      <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-violet" /> Looking it up
                    </p>
                  )}
                </div>
              </Row>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
