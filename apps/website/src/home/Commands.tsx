import { ArrowRight, Check, FileText, Hand, History, Languages, Mail, MonitorUp, PenLine } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Mascot } from "../components/Mascot";
import { cn } from "../lib/cn";
import { link } from "../lib/page";
import { useReducedMotion } from "../lib/useReducedMotion";

/* "Hey Lumi" as a list of things you can say, each with what appears on your screen. */

type Cmd = { id: string; say: string; icon: ComponentType<{ size?: number; strokeWidth?: number; className?: string }>; view: () => ReactNode };

const Panel = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="flex h-full flex-col">
    <div className="flex items-center gap-2 border-b border-fx/[0.07] px-4 py-3 text-[12.5px] text-muted">
      <Mascot size={14} state="listening" /> <span className="text-ink">Lumi</span> · {title}
    </div>
    <div className="relative flex-1 overflow-hidden p-5">{children}</div>
  </div>
);

const Note = ({ c, children, className, style }: { c?: string; children: ReactNode; className?: string; style?: React.CSSProperties }) => (
  <span className={cn("absolute rounded-lg border border-fx/10 px-3 py-2 text-[13px] font-medium shadow-[0_14px_30px_-16px_rgba(0,0,0,0.9)]", className)} style={{ background: c ?? "var(--note)", ...style }}>
    {children}
  </span>
);

export const COMMANDS: Cmd[] = [
  {
    id: "whiteboard",
    say: "Start a whiteboard.",
    icon: PenLine,
    view: () => (
      <Panel title="Whiteboard · Venue options">
        <div className="absolute inset-0" style={{ backgroundImage: "radial-gradient(rgb(var(--fx) / 0.1) 1px, transparent 1px)", backgroundSize: "18px 18px" }} />
        <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <g stroke="rgba(214,204,255,0.35)" strokeWidth="0.4" vectorEffect="non-scaling-stroke" fill="none">
            <line x1="22" y1="18" x2="48" y2="48" vectorEffect="non-scaling-stroke" />
            <line x1="78" y1="20" x2="52" y2="48" vectorEffect="non-scaling-stroke" />
            <line x1="48" y1="52" x2="24" y2="80" vectorEffect="non-scaling-stroke" />
            <line x1="52" y1="52" x2="76" y2="80" vectorEffect="non-scaling-stroke" />
          </g>
        </svg>
        <Note style={{ left: "6%", top: "10%" }}>Riverside Hall or the loft?</Note>
        <Note c="var(--note-amber)" style={{ right: "6%", top: "12%" }}>120 seats, 40 online</Note>
        <Note c="var(--note-violet)" style={{ left: "50%", top: "44%", transform: "translateX(-50%)" }}>Launch evening, the 14th</Note>
        <Note c="var(--note-green)" style={{ left: "6%", bottom: "10%" }}>Book the hall by Friday</Note>
        <Note style={{ right: "6%", bottom: "10%" }}>Livestream for the rest</Note>
      </Panel>
    ),
  },
  {
    id: "decided",
    say: "What did we decide last week?",
    icon: History,
    view: () => (
      <Panel title="Looking back">
        <div className="space-y-3">
          <p className="ml-auto w-fit max-w-[80%] rounded-2xl rounded-br-md bg-ink px-3.5 py-2 text-[13.5px] text-paper">What did we decide last week?</p>
          <div className="max-w-[88%] rounded-2xl rounded-bl-md border border-fx/10 bg-fx/[0.04] px-3.5 py-3 text-[13.5px] leading-relaxed">
            Two things. The launch moved to the 14th, and Sam is booking Riverside Hall.
            <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11.5px] text-muted">
              <span className="rounded-full border border-fx/10 px-2 py-0.5">Launch review · Tue</span>
              <span className="rounded-full border border-fx/10 px-2 py-0.5">Weekly sync · Thu</span>
            </div>
          </div>
        </div>
      </Panel>
    ),
  },
  {
    id: "screen",
    say: "What's on the screen?",
    icon: MonitorUp,
    view: () => (
      <Panel title="Reading the shared screen">
        <div className="rounded-xl border border-fx/10 bg-[var(--well)] p-4">
          <p className="text-[12px] text-muted">Shared by Priya · Sign-ups by month</p>
          <div className="mt-3 flex h-24 items-end gap-2">
            {[38, 44, 41, 52, 61, 74].map((h, i) => (
              <span key={i} className={cn("flex-1 rounded-t-md", i === 5 ? "bg-lilac" : "bg-fx/15")} style={{ height: `${h}%` }} />
            ))}
          </div>
        </div>
        <p className="mt-4 rounded-2xl border border-fx/10 bg-fx/[0.04] px-3.5 py-3 text-[13.5px] leading-relaxed">
          A bar chart of sign-ups by month. They rise steadily, and the last month is the highest.
        </p>
      </Panel>
    ),
  },
  {
    id: "translate",
    say: "Translate for me.",
    icon: Languages,
    view: () => (
      <Panel title="Live translation">
        <div className="space-y-3 text-[13.5px]">
          {[
            ["Marta", "¿Podemos mover la reunión al jueves?", "Can we move the meeting to Thursday?"],
            ["Marta", "El viernes tengo el día libre.", "I'm off on Friday."],
          ].map(([who, a, b]) => (
            <div key={a} className="rounded-xl border border-fx/10 bg-fx/[0.03] px-3.5 py-2.5">
              <p className="text-[11.5px] text-muted">{who}</p>
              <p className="mt-0.5 text-muted">{a}</p>
              <p className="mt-1">{b}</p>
            </div>
          ))}
        </div>
      </Panel>
    ),
  },
  {
    id: "draft",
    say: "Draft a plan for the launch evening.",
    icon: FileText,
    view: () => (
      <Panel title="Drafting a doc">
        <div className="rounded-xl border border-fx/10 bg-[var(--well)] p-5">
          <p className="text-[17px] font-medium tracking-[-0.02em]">Launch evening plan</p>
          <p className="mt-3 text-[11.5px] text-muted">Where and when</p>
          <p className="mt-1 text-[13.5px] text-ink/85">The 14th, at Riverside Hall. 120 seats, with a livestream.</p>
          <p className="mt-3 text-[11.5px] text-muted">Next steps</p>
          <p className="mt-1 flex items-center gap-1.5 text-[13.5px] text-ink/85"><Check size={13} className="text-lilac" /> Sam books the hall by Friday</p>
          <span className="mt-2 inline-block h-3 w-2/3 animate-[pulse-soft_1.4s_ease-in-out_infinite] rounded bg-fx/10" />
        </div>
      </Panel>
    ),
  },
  {
    id: "recap",
    say: "Send the recap.",
    icon: Mail,
    view: () => (
      <Panel title="Recap in your mail">
        <div className="rounded-xl border border-fx/10 bg-[var(--well)] text-[13.5px]">
          <div className="border-b border-fx/[0.07] px-4 py-2.5 text-muted">To: the people in the call</div>
          <div className="border-b border-fx/[0.07] px-4 py-2.5">Weekly launch sync: recap</div>
          <div className="space-y-1.5 px-4 py-3 text-ink/85">
            <p>3 decisions, 4 action items. The launch moves to the 14th, and Sam books the venue by Friday.</p>
          </div>
          <div className="flex justify-end px-4 pb-3">
            <span className="rounded-full bg-ink px-3.5 py-1.5 text-[12.5px] font-medium text-paper">You press send</span>
          </div>
        </div>
      </Panel>
    ),
  },
  {
    id: "stop",
    say: "Stop listening.",
    icon: Hand,
    view: () => (
      <Panel title="Anyone in the call can say it">
        <div className="flex h-full flex-col items-center justify-center text-center">
          <div className="lumi-glow">
            <Mascot size={72} state="paused" />
          </div>
          <p className="mt-5 text-[15px]">Stopped listening. Leaving the call now.</p>
          <p className="mt-1 text-[13px] text-muted">Lumi says it in the chat, then goes.</p>
        </div>
      </Panel>
    ),
  },
];

const SLASH: [string, string][] = [
  ["/summary", "the notes so far"],
  ["/actions", "who's doing what"],
  ["/translate hi", "the last few minutes in Hindi"],
  ["/search", "find where it was said"],
  ["/recap", "draft the follow-up email"],
  ["/stop", "Lumi stops listening"],
];

export function Commands() {
  const reduced = useReducedMotion();
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(([e]) => setVisible(Boolean(e?.isIntersecting)), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!auto || reduced || !visible) return;
    const t = window.setTimeout(() => setI((v) => (v + 1) % COMMANDS.length), 4200);
    return () => window.clearTimeout(t);
  }, [i, auto, reduced, visible]);

  const cmd = COMMANDS[i]!;
  return (
    <section id="hey-lumi" aria-labelledby="hey-lumi-title" className="relative px-5 py-28 sm:py-36">
      <div className="mx-auto max-w-[1120px]">
        <div className="max-w-[720px]">
          <p className="text-[15px] font-medium text-violet-brand">Hey Lumi</p>
          <h2 id="hey-lumi-title" className="mt-5 text-title text-ink">
            Say it out loud. <em>It appears on screen.</em>
          </h2>
          <p className="mt-6 max-w-[560px] text-[18px] leading-relaxed text-muted">
            In the middle of a call, say “Hey Lumi” and ask. Everyone sees the answer, the board or the doc the moment it's ready.
          </p>
        </div>

        <div ref={ref} className="mt-16 grid gap-6 lg:grid-cols-[0.9fr_1.1fr] lg:gap-10">
          <ul className="flex flex-col gap-1" role="tablist" aria-label="Things you can say to Lumi">
            {COMMANDS.map((c, k) => {
              const on = k === i;
              return (
                <li key={c.id} role="presentation">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={on}
                    aria-controls="hey-lumi-view"
                    onClick={() => {
                      setI(k);
                      setAuto(false);
                    }}
                    className={cn(
                      "group relative flex w-full items-center gap-4 overflow-hidden rounded-2xl px-4 py-3.5 text-left transition-colors",
                      on ? "glass-strong" : "hover:bg-fx/[0.04]",
                    )}
                  >
                    <c.icon size={18} strokeWidth={1.5} className={on ? "text-lilac" : "text-muted"} />
                    <span className={cn("text-[17px] tracking-[-0.015em] sm:text-[19px]", on ? "text-ink" : "text-muted group-hover:text-ink")}>
                      <span className="text-muted">Hey Lumi, </span>
                      {c.say.charAt(0).toLowerCase() + c.say.slice(1)}
                    </span>
                    {on && auto && !reduced && (
                      <span key={i} className="absolute bottom-0 left-4 right-4 h-px origin-left animate-[grow_4.2s_linear_forwards] bg-lilac/60" aria-hidden />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>

          <div id="hey-lumi-view" role="tabpanel" className="glass h-[400px] rounded-2xl p-1.5 sm:h-[440px]">
            <div className="h-full overflow-hidden rounded-[11px] bg-[var(--panel)]">
              <AnimatePresence mode="wait" initial={false}>
                <m.div
                  key={cmd.id}
                  initial={reduced ? false : { opacity: 0, y: 10, filter: "blur(4px)" }}
                  animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                  exit={reduced ? undefined : { opacity: 0, y: -6, transition: { duration: 0.15 } }}
                  transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                  className="h-full"
                >
                  {cmd.view()}
                </m.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
        <div className="glass mt-10 flex flex-col gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:p-6">
          <div className="sm:w-56 sm:shrink-0">
            <p className="text-[16px] font-semibold text-ink">Rather type?</p>
            <p className="mt-1 text-[14px] text-muted">The same things work as slash commands in the call's chat and in Lumi.</p>
          </div>
          <ul className="flex flex-wrap gap-2">
            {SLASH.map(([c, what]) => (
              <li key={c} className="glass-strong rounded-xl px-3 py-2 text-[14px]">
                <code className="font-semibold text-violet-brand">{c}</code> <span className="text-muted">{what}</span>
              </li>
            ))}
          </ul>
        </div>
        <a href={link("use-cases")} className="mt-10 inline-flex items-center gap-2 text-[15px] text-ink/85 hover:text-lilac">
          See every use case <ArrowRight size={15} />
        </a>
      </div>
    </section>
  );
}
