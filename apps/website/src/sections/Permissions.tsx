import { AnimatePresence, m } from "motion/react";
import { useState } from "react";
import { Mascot, type MascotState } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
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
    <section id="permissions" aria-labelledby="permissions-title" className="border-y-2 border-ink bg-white py-20 sm:py-28">
      <div className="page grid gap-12 lg:grid-cols-[1fr_0.9fr] lg:items-center lg:gap-16">
        <div>
          <Reveal>
            <h2 id="permissions-title" className="text-title text-ink text-balance">
              You decide when it joins.
            </h2>
            <p className="mt-5 max-w-[540px] text-[19px] leading-relaxed text-muted">
              Out of the box Lumi always asks. Pick how forward it should be, give Meet, Teams and Zoom different rules, or pause
              it until tomorrow.
            </p>
          </Reveal>
          <Reveal>
            <fieldset className="mt-10 space-y-2.5">
              <legend className="sr-only">How Lumi joins meetings</legend>
              {LEVELS.map((l) => {
                const on = level === l.id;
                return (
                  <label
                    key={l.id}
                    className={cn(
                      "flex cursor-pointer items-start gap-4 rounded-2xl border-2 p-4 transition-[background-color,border-color,box-shadow] duration-150",
                      on ? "border-ink bg-sun shadow-[4px_4px_0_var(--ink)]" : "border-ink/15 hover:border-ink/50",
                    )}
                  >
                    <input type="radio" name="join-level" value={l.id} checked={on} onChange={() => setLevel(l.id)} className="sr-only" />
                    <span aria-hidden className={cn("mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-white")}>
                      {on && <span className="h-2.5 w-2.5 rounded-full bg-ink" />}
                    </span>
                    <span>
                      <span className="flex flex-wrap items-center gap-2 text-[17px] font-bold">
                        {l.title}
                        {l.tag && <span className="rounded-full border-2 border-ink bg-white px-2 text-[12px] font-bold">{l.tag}</span>}
                      </span>
                      <span className="mt-0.5 block text-[15px] leading-relaxed text-ink/75">{l.short}</span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          </Reveal>
        </div>

        <Reveal className="relative flex flex-col items-center rounded-[28px] border-2 border-ink bg-lilac px-6 pb-10 pt-12 shadow-[6px_6px_0_var(--ink)]">
          <div className="min-h-[92px]" aria-live="polite">
            <AnimatePresence mode="wait" initial={false}>
              <m.p
                key={level}
                initial={reduced ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduced ? undefined : { opacity: 0, transition: { duration: 0.12 } }}
                className="sticker max-w-[300px] px-5 py-4 text-center text-[19px] font-bold leading-snug"
              >
                {SAYS[level]}
              </m.p>
            </AnimatePresence>
          </div>
          <Mascot size={200} state={ORB[level]} className="mt-6" />
          <p className="mt-8 max-w-[380px] text-center text-[15.5px] leading-relaxed text-ink/80">{current.preview}</p>
        </Reveal>
      </div>
    </section>
  );
}
