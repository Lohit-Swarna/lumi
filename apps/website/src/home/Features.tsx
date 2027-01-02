import { FileText, LayoutGrid, ListChecks, MessageCircleQuestion, ScrollText, Smartphone, type LucideIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { asset, Shot } from "../components/Marks";
import { Reveal } from "../components/ui/Reveal";
import { cn } from "../lib/cn";
import { useReducedMotion } from "../lib/useReducedMotion";

type Tab = { id: string; label: string; icon: LucideIcon; title: string; text: string; shot: { name: string; w: number; h: number; alt: string; phone?: boolean } };

const TABS: Tab[] = [
  {
    id: "notes", label: "Notes", icon: FileText, title: "What was decided, first thing you read",
    text: "A few lines on what happened, then the decisions, marked in yellow. Open questions and key points sit underneath.",
    shot: { name: "notes", w: 1400, h: 994, alt: "Lumi's page for the Spring launch review, with the summary and the three decisions highlighted." },
  },
  {
    id: "answers", label: "Live answers", icon: MessageCircleQuestion, title: "Answers in the call, with sources",
    text: "Someone asks “Hey Lumi, can we livestream from the hall?” and the answer shows up with the pages it came from. You choose whether Lumi posts it.",
    shot: { name: "live", w: 1400, h: 994, alt: "A suggested answer during the Weekly launch sync, with two sources and buttons to post it to the chat or say it out loud." },
  },
  {
    id: "actions", label: "To-dos", icon: ListChecks, title: "Every to-do has a name and a date",
    text: "Lumi lists who said they'd do what, and by when. Tick them off, edit them, or send them to your task tool.",
    shot: { name: "actions", w: 1600, h: 676, alt: "Four action items from the Spring launch review, each with an owner and a due date." },
  },
  {
    id: "transcript", label: "Transcript", icon: ScrollText, title: "The exact words, searchable",
    text: "Everything that was said, with who said it and when. Search one meeting or all of them, and jump straight to the moment.",
    shot: { name: "transcript", w: 1400, h: 994, alt: "The transcript of the Spring launch review with speakers and times." },
  },
  {
    id: "board", label: "Whiteboards", icon: LayoutGrid, title: "A whiteboard in one sentence",
    text: "“Hey Lumi, put the venue options on a whiteboard.” Notes land in columns, and you can move them around like sticky notes.",
    shot: { name: "board", w: 1200, h: 1177, alt: "A whiteboard called Venue options with notes sorted into Options, Pros and Open questions." },
  },
  {
    id: "phone", label: "On your phone", icon: Smartphone, title: "Read your meetings on your phone",
    text: "Scan a code once and read past meetings from your phone on the same Wi-Fi. Nothing goes through a server.",
    shot: { name: "phone", w: 560, h: 1115, alt: "The phone view of a meeting's summary with key points and decisions.", phone: true },
  },
];

/** What Lumi leaves you with, one tab at a time, on real screens. Advances by itself until you pick a tab. */
export function Features() {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);
  const [seen, setSeen] = useState(false);
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setSeen(!!e?.isIntersecting), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!auto || reduced || !seen) return;
    const t = window.setTimeout(() => setI((v) => (v + 1) % TABS.length), 6000);
    return () => window.clearTimeout(t);
  }, [i, auto, reduced, seen]);
  const tab = TABS[i]!;

  return (
    <section id="features" aria-labelledby="features-title" className="relative px-5 py-28 sm:py-36">
      <div className="mx-auto max-w-[1180px]">
        <Reveal className="mx-auto max-w-[760px] text-center">
          <p className="text-[15px] font-medium text-violet-brand">What you get</p>
          <h2 id="features-title" className="mt-4 text-title text-ink">
            The meeting, <em>already sorted.</em>
          </h2>
          <p className="mx-auto mt-5 max-w-[34rem] text-[18px] leading-relaxed text-muted">Real screens from Lumi. The meetings in them are made up.</p>
        </Reveal>

        <div ref={ref} className="mt-12">
          <div role="tablist" aria-label="What Lumi gives you" className="glass mx-auto flex w-fit max-w-full gap-1 overflow-x-auto rounded-2xl p-1.5">
            {TABS.map((t, k) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={k === i}
                aria-controls="features-panel"
                onClick={() => {
                  setI(k);
                  setAuto(false);
                }}
                className={cn("relative flex shrink-0 items-center gap-2 overflow-hidden rounded-xl px-3.5 py-2 text-[14.5px] transition-colors", k === i ? "bg-ink text-paper" : "text-muted hover:text-ink")}
              >
                <t.icon size={16} strokeWidth={1.75} />
                {t.label}
                {k === i && auto && !reduced && seen && <span key={i} className="absolute bottom-0 left-0 h-[2px] w-full origin-left animate-[grow_6s_linear_forwards] bg-[var(--mm-mark-strong)]" aria-hidden />}
              </button>
            ))}
          </div>

          <div id="features-panel" role="tabpanel" className="relative mt-10 grid items-center gap-10 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.6fr)]">
            <AnimatePresence mode="wait" initial={false}>
              <m.div key={tab.id + "-t"} initial={reduced ? false : { opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} exit={reduced ? undefined : { opacity: 0, x: 12 }} transition={{ duration: 0.35 }}>
                <h3 className="text-[28px] font-bold leading-tight tracking-[-0.025em] text-ink">{tab.title}</h3>
                <p className="mt-4 text-[17px] leading-relaxed text-muted">{tab.text}</p>
              </m.div>
            </AnimatePresence>
            <div className="relative">
              <div className="mesh overflow-hidden opacity-70" aria-hidden><i /></div>
              <AnimatePresence mode="wait" initial={false}>
                <m.div
                  key={tab.id}
                  initial={reduced ? false : { opacity: 0, y: 16, scale: 0.985 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reduced ? undefined : { opacity: 0, y: -10, transition: { duration: 0.18 } }}
                  transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                  className={cn("glass relative rounded-2xl p-1.5", tab.shot.phone && "mx-auto w-[min(300px,80%)] rounded-[34px] p-2")}
                >
                  <div className={cn("overflow-hidden rounded-xl", tab.shot.phone && "rounded-[28px]")}>
                    {tab.shot.phone ? (
                      <img src={asset(`shots/${tab.shot.name}.webp`)} alt={tab.shot.alt} width={tab.shot.w} height={tab.shot.h} loading="lazy" decoding="async" className="block h-auto w-full" />
                    ) : (
                      <Shot name={tab.shot.name} alt={tab.shot.alt} width={tab.shot.w} height={tab.shot.h} />
                    )}
                  </div>
                </m.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
