import { AnimatePresence, m } from "motion/react";
import { useState } from "react";
import { Mascot, type MascotState } from "../components/Mascot";
import { Section, SectionHeader } from "../components/ui/Section";
import { cn } from "../lib/cn";
import { useReducedMotion } from "../lib/useReducedMotion";
import { LEVELS, type JoinPolicy } from "./permissions";

const ORB: Record<JoinPolicy, MascotState> = { ask: "asking", auto: "listening", calendar: "asking", quiet: "listening", never: "paused" };
const SAYS: Record<JoinPolicy, string> = {
  ask: "Hey, can I join in?",
  auto: "I've joined. Say the word and I'll leave.",
  calendar: "It's on your calendar, so I'm in.",
  quiet: "Listening quietly. Notes only.",
  never: "Zzz. Wake me when you need me.",
};

export function Permissions() {
  const [level, setLevel] = useState<JoinPolicy>("ask");
  const reduced = useReducedMotion();
  const current = LEVELS.find((l) => l.id === level)!;
  return (
    <Section id="permissions">
      <SectionHeader id="permissions" eyebrow="Your rules" title="You decide when it joins.">
        Out of the box Lumi always asks. Pick how forward it should be, give Meet, Teams and Zoom different rules, or pause it
        until tomorrow.
      </SectionHeader>
      <div className="grid border-t border-line lg:grid-cols-[1.1fr_0.9fr]">
        <fieldset className="border-b border-line lg:border-b-0 lg:border-r">
          <legend className="sr-only">How Lumi joins meetings</legend>
          {LEVELS.map((l) => {
            const on = level === l.id;
            return (
              <label
                key={l.id}
                className={cn(
                  "flex cursor-pointer items-start gap-4 border-b border-line px-5 py-5 transition-colors last:border-b-0 sm:px-10",
                  on ? "bg-white" : "hover:bg-ink/[0.025]",
                )}
              >
                <input type="radio" name="join-level" value={l.id} checked={on} onChange={() => setLevel(l.id)} className="sr-only" />
                <span aria-hidden className={cn("mt-1.5 flex h-4 w-4 shrink-0 items-center justify-center border", on ? "border-ink bg-ink" : "border-ink/40")}>
                  {on && <span className="h-1.5 w-1.5 bg-paper" />}
                </span>
                <span>
                  <span className="flex flex-wrap items-center gap-2 text-[19px] tracking-[-0.02em]">
                    {l.title}
                    {l.tag && <span className="border border-line px-1.5 text-[12px] text-muted">{l.tag}</span>}
                  </span>
                  <span className="mt-1 block text-[15px] leading-relaxed text-muted">{l.short}</span>
                </span>
              </label>
            );
          })}
        </fieldset>

        <div className="relative flex min-h-[460px] flex-col items-center justify-center overflow-hidden bg-[#efeaff] px-6 py-14">
          <div aria-hidden className="absolute bottom-0 left-0 h-[70px] w-[120px] bg-lilac" />
          <div aria-hidden className="absolute bottom-0 right-0 h-[110px] w-[70px] bg-sun" />
          <div className="min-h-[84px]" aria-live="polite">
            <AnimatePresence mode="wait" initial={false}>
              <m.p
                key={level}
                initial={reduced ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduced ? undefined : { opacity: 0, transition: { duration: 0.12 } }}
                className="max-w-[300px] rounded-2xl bg-white px-5 py-4 text-center text-[19px] leading-snug tracking-[-0.02em] shadow-[0_18px_40px_-24px_rgba(17,16,20,0.45)]"
              >
                {SAYS[level]}
              </m.p>
            </AnimatePresence>
          </div>
          <Mascot size={150} state={ORB[level]} className="relative mt-6" />
          <p className="relative mt-8 max-w-[380px] text-center text-[15.5px] leading-relaxed text-ink/75">{current.preview}</p>
        </div>
      </div>
    </Section>
  );
}
