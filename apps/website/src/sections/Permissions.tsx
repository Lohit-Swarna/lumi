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
      <SectionHeader id="permissions" eyebrow="Your rules" title={<>You decide <em>when it joins.</em></>}>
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
                  on ? "bg-white/[0.045]" : "hover:bg-white/[0.025]",
                )}
              >
                <input type="radio" name="join-level" value={l.id} checked={on} onChange={() => setLevel(l.id)} className="sr-only" />
                <span aria-hidden className={cn("mt-1.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border", on ? "border-lilac bg-lilac shadow-[0_0_12px_rgba(214,204,255,0.7)]" : "border-white/30")}>
                  {on && <span className="h-1.5 w-1.5 rounded-full bg-paper" />}
                </span>
                <span>
                  <span className="flex flex-wrap items-center gap-2 text-[18px] tracking-[-0.015em]">
                    {l.title}
                    {l.tag && <span className="rounded-full border border-line px-2 text-[12px] text-muted">{l.tag}</span>}
                  </span>
                  <span className="mt-1 block text-[15px] leading-relaxed text-muted">{l.short}</span>
                </span>
              </label>
            );
          })}
        </fieldset>

        <div className="relative flex min-h-[460px] flex-col items-center justify-center overflow-hidden px-6 py-14">
          <div aria-hidden className="spotlight pointer-events-none absolute left-1/2 top-1/2 h-[620px] w-[620px] -translate-x-1/2 -translate-y-1/2" />
          <div className="min-h-[84px]" aria-live="polite">
            <AnimatePresence mode="wait" initial={false}>
              <m.p
                key={level}
                initial={reduced ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduced ? undefined : { opacity: 0, transition: { duration: 0.12 } }}
                className="glass edge relative max-w-[300px] rounded-2xl px-5 py-4 text-center text-[18px] leading-snug"
              >
                {SAYS[level]}
              </m.p>
            </AnimatePresence>
          </div>
          <div className="lumi-glow relative mt-8">
            <Mascot size={150} state={ORB[level]} />
          </div>
          <p className="relative mt-8 max-w-[380px] text-center text-[15.5px] leading-relaxed text-muted">{current.preview}</p>
        </div>
      </div>
    </Section>
  );
}
