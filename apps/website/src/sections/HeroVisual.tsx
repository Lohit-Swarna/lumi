import { AnimatePresence, m } from "motion/react";
import { Mic, PhoneOff, Video } from "lucide-react";
import { Avatar, PEOPLE } from "../components/Avatar";
import { AskButtons, Bubble } from "../components/Bubble";
import { Mascot, type MascotState } from "../components/Mascot";
import { cn } from "../lib/cn";
import { useSequence } from "../lib/useSequence";

/*
 * The hero illustration: the corner of a desktop. Lumi rests by the edge, a meeting window opens,
 * Lumi asks to join, gets a yes, listens, and answers a question. Then it starts over.
 *
 * step: 0 idle desktop, 1 meeting opens, 2 asking, 3 "Join" pressed, 4 joined and listening,
 *       5 someone asks Lumi, 6 Lumi answers
 */
const DURATIONS = [1600, 1100, 2600, 500, 2300, 1700, 4200];
const STILL = 2;
const ease = [0.22, 1, 0.36, 1] as const;

function mascotFor(step: number): MascotState {
  if (step === 2 || step === 3) return "asking";
  if (step === 4) return "listening";
  if (step === 5) return "thinking";
  if (step === 6) return "speaking";
  return "idle";
}

export function HeroVisual() {
  const { ref, step, reduced } = useSequence<HTMLDivElement>(DURATIONS, STILL);
  const meetingOpen = step >= 1;
  const joined = step >= 4;
  const pop = (delay = 0) =>
    reduced
      ? { initial: false as const }
      : {
          initial: { opacity: 0, y: 8, scale: 0.97 },
          animate: { opacity: 1, y: 0, scale: 1 },
          exit: { opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.18 } },
          transition: { duration: 0.32, delay, ease },
        };

  return (
    <div
      ref={ref}
      role="img"
      aria-label="Illustration: the corner of a desktop. A meeting window opens and Lumi, a small glowing orb with eyes, asks: Hey, can I join in? After Join is pressed, Lumi listens, takes notes and answers a question with a source."
      className="relative aspect-[5/4] w-full overflow-hidden rounded-[18px] border border-line bg-surface-1 shadow-[var(--mm-shadow)] sm:aspect-[4/3]"
    >
      {/* wallpaper */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(120% 90% at 100% 100%, color-mix(in oklab, var(--mm-violet) 16%, transparent), transparent 60%), radial-gradient(80% 70% at 0% 0%, color-mix(in oklab, var(--mm-blue) 9%, transparent), transparent 60%), var(--mm-surface-1)",
        }}
      />
      <div aria-hidden className="dot-grid absolute inset-0 opacity-60" />

      {/* menu bar */}
      <div className="absolute inset-x-0 top-0 flex h-7 items-center justify-between border-b border-line/70 bg-surface-2/70 px-3.5 text-[11px] text-muted backdrop-blur-sm">
        <div className="flex items-center gap-3.5">
          <span className="h-2 w-2 rounded-full bg-line-strong" />
          <span className="font-medium text-fg/80">Calendar</span>
          <span className="hidden sm:inline">File</span>
          <span className="hidden sm:inline">View</span>
        </div>
        <div className="flex items-center gap-2.5">
          <Mascot size={14} glow={false} className="lumi-small" state={joined ? "listening" : "idle"} />
          <span className="font-mono">Tue 9:58</span>
        </div>
      </div>

      {/* meeting window */}
      <AnimatePresence>
        {meetingOpen && (
          <m.div
            key="meeting"
            {...(reduced
              ? { initial: false }
              : {
                  initial: { opacity: 0, y: 18, scale: 0.98 },
                  animate: { opacity: 1, y: 0, scale: 1 },
                  exit: { opacity: 0, y: 10, transition: { duration: 0.3 } },
                  transition: { duration: 0.5, ease },
                })}
            className="absolute left-[5%] top-[13%] w-[78%] overflow-hidden rounded-[12px] border border-line-strong bg-surface-2 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.6)] light:shadow-[0_24px_60px_-28px_rgba(23,22,27,0.3)] sm:w-[72%]"
          >
            <div className="flex items-center gap-2.5 border-b border-line px-3 py-2">
              <span className="flex gap-1">
                <span className="h-2 w-2 rounded-full bg-line-strong" />
                <span className="h-2 w-2 rounded-full bg-line-strong" />
                <span className="h-2 w-2 rounded-full bg-line-strong" />
              </span>
              <span className="truncate text-[11.5px] text-muted">Weekly launch sync</span>
              <AnimatePresence>
                {joined && (
                  <m.span
                    key="pill"
                    {...pop(0.15)}
                    className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-violet/30 bg-violet-soft px-1.5 py-0.5 text-[10.5px] text-violet"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-violet animate-pulse-soft" />
                    Lumi is taking notes
                  </m.span>
                )}
              </AnimatePresence>
            </div>
            <div className="grid grid-cols-2 gap-1.5 p-1.5">
              {PEOPLE.map((p) => (
                <div
                  key={p.name}
                  className={cn(
                    "relative flex aspect-[16/10] items-center justify-center rounded-md border bg-surface-3/60 transition-[border-color,box-shadow] duration-300",
                    step === 5 && p.name === "Lena" ? "border-violet/60 shadow-[0_0_0_2px_var(--mm-violet-soft)]" : "border-line",
                  )}
                >
                  <Avatar initials={p.initials} hue={p.hue} size={30} />
                  <span className="absolute bottom-1 left-1 rounded-[4px] bg-bg/70 px-1 py-px text-[9.5px] text-fg">{p.name}</span>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-center gap-1.5 pb-2" aria-hidden>
              {[Mic, Video].map((Icon, i) => (
                <span key={i} className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-line bg-surface-1 text-muted">
                  <Icon size={11} strokeWidth={1.75} />
                </span>
              ))}
              <span className="inline-flex h-6 w-8 items-center justify-center rounded-full bg-bad/90 text-white">
                <PhoneOff size={11} strokeWidth={1.75} />
              </span>
            </div>
          </m.div>
        )}
      </AnimatePresence>

      {/* Lumi, docked at the corner */}
      <div className="absolute bottom-[5%] right-[4%] flex flex-col items-end gap-3">
        <AnimatePresence mode="wait">
          {(step === 2 || step === 3) && (
            <m.div key="ask" {...pop()} className="origin-bottom-right">
              <Bubble tail="bottom" className="w-[214px] p-3.5 sm:w-[236px]">
                <p className="text-[14px] font-medium tracking-[-0.01em] text-fg">Hey, can I join in?</p>
                <p className="mt-1 text-[11.5px] text-muted">Weekly launch sync · Google Meet</p>
                <div className="mt-3">
                  <AskButtons pressed={step === 3 ? "join" : null} size="sm" />
                </div>
              </Bubble>
            </m.div>
          )}
          {step === 4 && (
            <m.div key="joined" {...pop()} className="origin-bottom-right">
              <Bubble tail="bottom" className="w-[214px] px-3.5 py-3 sm:w-[236px]">
                <p className="text-[13px] font-medium text-fg">I'm in. Taking notes.</p>
                <p className="mt-1 text-[11.5px] text-muted">I told everyone I'm an AI assistant.</p>
              </Bubble>
            </m.div>
          )}
          {step === 5 && (
            <m.div key="heard" {...pop()} className="origin-bottom-right">
              <Bubble tail="bottom" className="w-[214px] px-3.5 py-3 sm:w-[236px]">
                <p className="text-[11.5px] text-muted">Lena asked</p>
                <p className="mt-1 text-[13px] leading-snug text-fg">
                  <span className="text-violet">Hey Lumi</span>, 9 am Berlin is what time in Tokyo?
                </p>
              </Bubble>
            </m.div>
          )}
          {step === 6 && (
            <m.div key="answer" {...pop()} className="origin-bottom-right">
              <Bubble tail="bottom" className="w-[214px] px-3.5 py-3 sm:w-[236px]">
                <p className="text-[13px] leading-snug text-fg">
                  5 pm in Tokyo. Japan is eight hours ahead of Berlin in winter.
                  <span className="ml-1 inline-flex h-4 min-w-4 -translate-y-px items-center justify-center rounded-[4px] bg-violet-soft px-1 align-middle font-mono text-[10px] text-violet">
                    1
                  </span>
                </p>
                <p className="mt-2 flex items-center gap-1.5 border-t border-line pt-2 text-[11px] text-faint">
                  <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border border-line font-mono text-[9px]">1</span>
                  timeanddate.com
                </p>
              </Bubble>
            </m.div>
          )}
        </AnimatePresence>
        <Mascot state={mascotFor(step)} size={76} className="-mr-1" />
      </div>
    </div>
  );
}
