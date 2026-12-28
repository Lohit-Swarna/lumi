import { AnimatePresence, m } from "motion/react";
import { Clock } from "lucide-react";
import { useState } from "react";
import { Mascot, type MascotState } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { cn } from "../lib/cn";
import { useReducedMotion } from "../lib/useReducedMotion";
import { LEVELS, type JoinPolicy } from "./permissions";

const ORB: Record<JoinPolicy, MascotState> = { ask: "asking", auto: "listening", calendar: "asking", quiet: "listening", never: "paused" };
const SAYS: Record<JoinPolicy, { title: string; sub: string }> = {
  ask: { title: "Hey, can I join in?", sub: "Weekly launch sync · Google Meet" },
  auto: { title: "I've joined Weekly launch sync.", sub: "Say the word and I'll leave." },
  calendar: { title: "This one's on your calendar, so I'm in.", sub: "Surprise calls still get a question." },
  quiet: { title: "Listening quietly.", sub: "No chat messages, just notes for you." },
  never: { title: "Zzz.", sub: "Wake me up whenever you like." },
};

export function Permissions() {
  const [level, setLevel] = useState<JoinPolicy>("ask");
  const reduced = useReducedMotion();
  const current = LEVELS.find((l) => l.id === level)!;
  return (
    <Section id="permissions" className="border-t border-line">
      <SectionHeader id="permissions" eyebrow="You're in charge" title="Lumi joins on your terms.">
        Out of the box it always asks. Pick how forward it should be, set a different rule for each meeting app, or pause it
        for a while.
      </SectionHeader>

      <Reveal className="card mt-14 grid overflow-hidden lg:grid-cols-[1fr_1.05fr]">
        <fieldset className="p-3 sm:p-4">
          <legend className="sr-only">How Lumi joins meetings</legend>
          {LEVELS.map((l) => (
            <label
              key={l.id}
              className={cn(
                "flex cursor-pointer items-start gap-3.5 rounded-lg border p-4 transition-colors duration-150",
                level === l.id ? "border-line-strong bg-surface-2" : "border-transparent hover:bg-surface-2/60",
              )}
            >
              <input
                type="radio"
                name="join-level"
                value={l.id}
                checked={level === l.id}
                onChange={() => setLevel(l.id)}
                className="lumi-radio mt-0.5"
              />
              <span>
                <span className="flex items-center gap-2 text-[15px] font-medium text-fg">
                  {l.title}
                  {l.tag && <span className="rounded-full bg-violet-soft px-2 py-0.5 text-[11px] font-medium text-violet">{l.tag}</span>}
                </span>
                <span className="mt-1 block text-[14px] leading-relaxed text-muted">{l.short}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <div className="relative flex min-h-[360px] flex-col border-t border-line lg:border-l lg:border-t-0">
          <div aria-hidden className="dot-grid absolute inset-0 opacity-50" />
          <div aria-hidden className="absolute inset-0 bg-[radial-gradient(60%_60%_at_70%_50%,color-mix(in_oklab,var(--mm-violet)_14%,transparent),transparent)]" />
          <div className="relative flex flex-1 items-center justify-center gap-5 p-8">
            <AnimatePresence mode="wait" initial={false}>
              <m.div
                key={level}
                initial={reduced ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduced ? undefined : { opacity: 0, transition: { duration: 0.12 } }}
                transition={{ duration: 0.28 }}
                className="max-w-[230px] rounded-xl border border-line-strong bg-surface-1 p-4 text-left shadow-lg"
              >
                <p className="text-[14.5px] font-medium text-fg">{SAYS[level].title}</p>
                <p className="mt-1 text-[12.5px] text-muted">{SAYS[level].sub}</p>
              </m.div>
            </AnimatePresence>
            <Mascot size={96} state={ORB[level]} />
          </div>
          <p className="relative border-t border-line px-6 py-4 text-[14px] text-muted" aria-live="polite">
            {current.preview}
          </p>
        </div>
      </Reveal>

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Reveal className="card p-6">
          <h3 className="text-[15px] font-semibold text-fg">A rule for each app</h3>
          <dl className="mt-4 divide-y divide-line rounded-lg border border-line text-[14px]">
            {[
              ["Google Meet", "Always ask"],
              ["Microsoft Teams", "Join quietly"],
              ["Zoom", "Join without asking"],
            ].map(([app, rule]) => (
              <div key={app} className="flex justify-between px-4 py-2.5">
                <dt className="text-fg">{app}</dt>
                <dd className="text-muted">{rule}</dd>
              </div>
            ))}
          </dl>
        </Reveal>
        <Reveal delay={0.05} className="card p-6">
          <h3 className="text-[15px] font-semibold text-fg">Need a break? Pause it.</h3>
          <div className="mt-4 flex items-center gap-3 rounded-lg border border-line p-4">
            <Mascot size={36} state="paused" glow={false} />
            <div>
              <p className="text-[14px] text-fg">Paused until tomorrow</p>
              <p className="text-[13px] text-muted">While paused, Lumi doesn't listen or ask.</p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {["For 1 hour", "Until tomorrow", "Until I turn it back on"].map((t) => (
              <span key={t} className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-[12.5px] text-muted">
                <Clock size={12} strokeWidth={1.75} /> {t}
              </span>
            ))}
          </div>
        </Reveal>
      </div>
    </Section>
  );
}
