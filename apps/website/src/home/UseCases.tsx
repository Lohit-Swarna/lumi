import { Briefcase, Check, GraduationCap, Rocket, Users, type LucideIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useState } from "react";
import { Mascot } from "../components/Mascot";
import { IconTile, type Tone } from "../components/ui/IconTile";
import { Reveal } from "../components/ui/Reveal";
import { MARKS } from "../lib/brands";
import { cn } from "../lib/cn";
import { useReducedMotion } from "../lib/useReducedMotion";
import { BrandMark } from "./WorksWith";

const TONE: Tone[] = ["violet", "sky", "mint", "amber"];

type Case = { id: string; label: string; icon: LucideIcon; title: string; text: string; ask: string; answer: string; after: string[]; sendTo: string[] };

const CASES: Case[] = [
  {
    id: "sales", label: "Sales", icon: Briefcase,
    title: "Catch what the customer actually asked for",
    text: "Stay in the conversation instead of typing. Lumi keeps the questions, objections and next steps, and logs the call where your team tracks deals.",
    ask: "Hey Lumi, what did they say about delivery dates?",
    answer: "They need stock in 3 stores by March 2, and asked if staff training can be done on a call.",
    after: ["Next step: send the delivery plan by Friday", "Follow-up email drafted for you to send"],
    sendTo: ["hubspot", "salesforce", "slack"],
  },
  {
    id: "students", label: "Students", icon: GraduationCap,
    title: "Lectures and study groups, in your language",
    text: "Lumi writes down the class as it happens, translates what's said, and lets you search every lecture later. It all stays on your own laptop.",
    ask: "/translate hi",
    answer: "पिछले तीन मिनट: प्रोफ़ेसर ने कहा कि अगले हफ़्ते की परीक्षा में अध्याय 4 और 5 आएंगे।",
    after: ["Chapters 4 and 5 are in next week's test", "Search: “photosynthesis” found in 3 lectures"],
    sendTo: ["notion", "googledocs"],
  },
  {
    id: "teams", label: "Teams", icon: Users,
    title: "Standups and reviews that end with owners",
    text: "Every decision and to-do comes with a name and a date. Send the to-dos to your task tool in one click, and the recap to the channel.",
    ask: "/actions",
    answer: "4 open: Sam books Riverside Hall (Fri), Priya sends invites (Jan 20), Lena finishes the cover (Jan 17), Diego confirms photos (Jan 24).",
    after: ["4 tasks created in Linear", "Recap posted to #launch"],
    sendTo: ["linear", "jira", "asana", "trello"],
  },
  {
    id: "founders", label: "Founders", icon: Rocket,
    title: "Investor and customer calls, all searchable",
    text: "Ask about any call weeks later and get the answer with the moment it was said. Nothing is uploaded, so sensitive calls stay with you.",
    ask: "Hey Lumi, what did we promise Northwind last month?",
    answer: "A pilot in 3 stores first, with display stands shipped by the 3rd. Said by Diego in the Northwind onboarding call, 14:32.",
    after: ["Found in 2 meetings", "Jump to the moment in the transcript"],
    sendTo: ["notion", "discord", "googledocs"],
  },
];

/** Four kinds of people who use Lumi, each with a question they'd ask and what they get back. */
export function UseCases() {
  const [i, setI] = useState(0);
  const reduced = useReducedMotion();
  const c = CASES[i]!;
  return (
    <section id="use-cases" aria-labelledby="use-cases-title" className="relative overflow-hidden px-5 py-28 sm:py-36">
      <div className="mesh overflow-hidden" aria-hidden><i /></div>
      <div className="relative mx-auto max-w-[1180px]">
        <Reveal className="max-w-[720px]">
          <p className="text-[15px] font-medium text-violet-brand">Use cases</p>
          <h2 id="use-cases-title" className="mt-4 text-title text-ink">
            Made for the calls <em>you actually have.</em>
          </h2>
        </Reveal>
        <div className="mt-12 grid gap-8 lg:grid-cols-[260px_minmax(0,1fr)]">
          <div role="tablist" aria-label="Who uses Lumi" className="flex gap-2 overflow-x-auto lg:flex-col">
            {CASES.map((x, k) => (
              <button
                key={x.id}
                type="button"
                role="tab"
                aria-selected={k === i}
                aria-controls="use-case-panel"
                onClick={() => setI(k)}
                className={cn("flex shrink-0 items-center gap-3 rounded-2xl px-4 py-3.5 text-left text-[17px] font-medium transition-all", k === i ? "glass-strong text-ink" : "text-muted hover:text-ink")}
              >
                <IconTile icon={x.icon} tone={TONE[k % TONE.length]!} size={36} className={cn("transition-[filter,opacity]", k !== i && "opacity-70 grayscale-[60%]")} />
                {x.label}
              </button>
            ))}
          </div>
          <div id="use-case-panel" role="tabpanel" className="glass rounded-3xl p-6 sm:p-10">
            <AnimatePresence mode="wait" initial={false}>
              <m.div key={c.id} initial={reduced ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={reduced ? undefined : { opacity: 0, y: -8 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} className="grid gap-10 md:grid-cols-2">
                <div>
                  <h3 className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-ink">{c.title}</h3>
                  <p className="mt-4 text-[16.5px] leading-relaxed text-muted">{c.text}</p>
                  <p className="mt-8 text-[13.5px] text-muted">Sends to</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {c.sendTo.map((id) => (
                      <span key={id} className="glass-strong inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[13.5px] text-ink">
                        <BrandMark brand={MARKS[id]!} size={15} /> {MARKS[id]!.name}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="space-y-3">
                  <div className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-md bg-ink px-4 py-2.5 text-[14.5px] text-paper">{c.ask}</div>
                  <m.div initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35, duration: 0.4 }} className="glass-strong flex gap-3 rounded-2xl rounded-bl-md p-3.5">
                    <Mascot size={26} state="speaking" className="shrink-0" />
                    <p className="text-[14.5px] leading-relaxed text-ink">{c.answer}</p>
                  </m.div>
                  <ul className="space-y-2 pt-3">
                    {c.after.map((a, k) => (
                      <m.li key={a} initial={reduced ? false : { opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.6 + k * 0.15, duration: 0.35 }} className="flex items-center gap-2.5 text-[14.5px] text-ink">
                        <span className="flex size-5 items-center justify-center rounded-full bg-[var(--mm-green)] text-white"><Check size={12} strokeWidth={3} /></span>
                        {a}
                      </m.li>
                    ))}
                  </ul>
                </div>
              </m.div>
            </AnimatePresence>
          </div>
        </div>
        <p className="mt-5 text-[13.5px] text-muted">Example questions and answers; the people and companies in them are made up.</p>
      </div>
    </section>
  );
}
