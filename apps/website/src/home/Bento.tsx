import { Check, Globe, HardDrive } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useState, type ReactNode } from "react";
import { Mascot, type MascotState } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { cn } from "../lib/cn";
import { LEVELS, type JoinPolicy } from "../sections/permissions";

const ORB: Record<JoinPolicy, MascotState> = { ask: "asking", auto: "listening", calendar: "asking", quiet: "listening", never: "paused" };
const SAYS: Record<JoinPolicy, string> = {
  ask: "Hey, can I join in?",
  auto: "I've joined. Say the word and I'll leave.",
  calendar: "It's on your calendar, so I'm in.",
  quiet: "Listening quietly. Notes only.",
  never: "Zzz. Wake me when you need me.",
};

function Tile({ title, body, children, className, delay = 0 }: { title: string; body: string; children: ReactNode; className?: string; delay?: number }) {
  return (
    <Reveal delay={delay} className={cn("frame-light", className)}>
      <div className="flex h-full flex-col overflow-hidden rounded-[21px] bg-[#0c0b11]">
        <div className="relative flex-1 overflow-hidden">{children}</div>
        <div className="p-6 pt-5 sm:p-7 sm:pt-5">
          <h3 className="text-[20px] tracking-[-0.025em]">{title}</h3>
          <p className="mt-1.5 max-w-[440px] text-[15px] leading-relaxed text-muted">{body}</p>
        </div>
      </div>
    </Reveal>
  );
}

export function AskFirst() {
  const [level, setLevel] = useState<JoinPolicy>("ask");
  return (
    <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-6 p-6 sm:flex-row sm:gap-10">
      <div className="flex flex-col items-center">
        <div className="min-h-[52px]" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            <m.p key={level} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="glass edge relative rounded-2xl px-4 py-2.5 text-[14.5px]">
              {SAYS[level]}
            </m.p>
          </AnimatePresence>
        </div>
        <div className="lumi-glow mt-4">
          <Mascot size={92} state={ORB[level]} />
        </div>
      </div>
      <fieldset className="flex flex-wrap justify-center gap-1.5 sm:max-w-[300px] sm:flex-col sm:items-stretch">
        <legend className="sr-only">When Lumi joins</legend>
        {LEVELS.map((l) => (
          <label key={l.id} className={cn("cursor-pointer rounded-full border px-3.5 py-1.5 text-[13.5px] transition-colors sm:rounded-xl", level === l.id ? "border-lilac/50 bg-lilac/10 text-ink" : "border-white/10 text-muted hover:text-ink")}>
            <input type="radio" name="bento-level" className="sr-only" checked={level === l.id} onChange={() => setLevel(l.id)} />
            {l.title}
          </label>
        ))}
      </fieldset>
    </div>
  );
}

export function Bento() {
  return (
    <section id="features" aria-labelledby="features-title" className="px-5 pb-28 sm:pb-36">
      <div className="mx-auto max-w-[1120px]">
        <div className="max-w-[720px]">
          <p className="text-[13px] uppercase tracking-[0.16em] text-muted">How it behaves</p>
          <h2 id="features-title" className="mt-5 text-title text-ink">
            Polite in the call. <em>Thorough after it.</em>
          </h2>
        </div>
        <div className="mt-14 grid gap-4 md:grid-cols-3">
          <Tile className="md:col-span-2" title="It asks before it joins." body="Lumi waits for your yes every time. Or choose how forward it should be, with a different rule for Meet, Teams and Zoom.">
            <AskFirst />
          </Tile>
          <Tile delay={0.05} title="Notes with names and dates." body="Decisions and action items appear while people talk, each with who and when.">
            <div className="space-y-2 p-6 pb-0">
              {[["Decided", "Launch moves to the 14th"], ["Action", "Dev fixes sign-up · Tue"], ["Action", "Sam books the venue · Fri"]].map(([k, t], i) => (
                <div key={t} className="flex items-center gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 text-[13.5px]" style={{ opacity: 1 - i * 0.18 }}>
                  {k === "Action" ? <Check size={14} className="text-lilac" /> : <span className="h-1.5 w-1.5 rounded-full bg-lilac" />}
                  {t}
                </div>
              ))}
            </div>
          </Tile>
          <Tile delay={0.05} title="Answers you can check." body="Ask anything mid-call. The answer lands in the chat with where it came from.">
            <div className="space-y-2 p-6 pb-0 text-[13.5px]">
              <p className="ml-auto w-fit rounded-2xl rounded-br-md bg-ink px-3 py-1.5 text-paper">How many fit in the hall?</p>
              <div className="w-fit rounded-2xl rounded-bl-md border border-white/10 bg-white/[0.04] px-3 py-2">
                120 people.
                <p className="mt-1 flex items-center gap-1 text-[11.5px] text-muted"><Globe size={11} /> venue website</p>
              </div>
            </div>
          </Tile>
          <Tile delay={0.1} title="A recap before anyone leaves." body="Lumi posts a short summary in the call's chat. The full notes wait on your computer.">
            <div className="p-6 pb-0">
              <div className="rounded-xl bg-ink p-4 text-paper">
                <p className="text-[11px] uppercase tracking-[0.12em] text-paper/60">Recap</p>
                <p className="mt-1 text-[14px] font-medium">3 decisions · 4 action items</p>
                <p className="mt-1 text-[12.5px] text-paper/70">All with owners and dates.</p>
              </div>
            </div>
          </Tile>
          <Tile delay={0.15} title="It all stays on your computer." body="Listening, notes and answers happen on your own machine. No cloud copy, and the audio is never kept.">
            <div className="flex items-center gap-4 p-6 pb-0">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04]"><HardDrive size={20} strokeWidth={1.5} /></span>
              <div className="space-y-1 text-[13px]">
                <p><span className="text-muted">Audio</span> · never kept</p>
                <p><span className="text-muted">Notes</span> · on this computer</p>
                <p><span className="text-muted">Web search</span> · only after you say yes</p>
              </div>
            </div>
          </Tile>
        </div>
      </div>
    </section>
  );
}
