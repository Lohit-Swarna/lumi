import { FileText, LayoutGrid, ListChecks, MessageCircleQuestion, ScrollText, Smartphone, type LucideIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Shot } from "../components/Marks";
import { PhoneFrame, WindowFrame } from "../components/ui/Frames";
import { IconTile, type Tone } from "../components/ui/IconTile";
import { Reveal } from "../components/ui/Reveal";
import { cn } from "../lib/cn";
import { useReducedMotion } from "../lib/useReducedMotion";
import { PhoneScreen } from "./PhoneScreen";

type Step = { id: string; label: string; icon: LucideIcon; tone: Tone; title: string; text: string; window: string; shot: { name: string; w: number; h: number; alt: string; phone?: boolean } };

const STEPS: Step[] = [
  {
    id: "notes", label: "Notes", icon: FileText, tone: "violet", window: "Spring launch review", title: "What was decided, first thing you read",
    text: "A few lines on what happened, then the decisions, marked in yellow. Open questions and key points sit underneath.",
    shot: { name: "hero", w: 1216, h: 752, alt: "Lumi's page for the Spring launch review, with the summary and the three decisions highlighted." },
  },
  {
    id: "answers", label: "Live answers", icon: MessageCircleQuestion, tone: "rose", window: "Weekly launch sync", title: "Answers in the call, with sources",
    text: "Someone asks “Hey Lumi, can we livestream from the hall?” and the answer shows up with the pages it came from. You choose whether Lumi posts it.",
    shot: { name: "live-focus", w: 1865, h: 748, alt: "A suggested answer during the Weekly launch sync, with two sources and buttons to post it to the chat or say it out loud." },
  },
  {
    id: "actions", label: "To-dos", icon: ListChecks, tone: "mint", window: "Action items", title: "Every to-do has a name and a date",
    text: "Lumi lists who said they'd do what, and by when. Tick them off, edit them, or send them to your task tool.",
    shot: { name: "actions-focus", w: 1283, h: 723, alt: "Four action items from the Spring launch review, each with an owner and a due date." },
  },
  {
    id: "transcript", label: "Transcript", icon: ScrollText, tone: "sky", window: "Transcript", title: "The exact words, searchable",
    text: "Everything that was said, with who said it and when. Search one meeting or all of them, and jump straight to the moment.",
    shot: { name: "transcript-focus", w: 1283, h: 563, alt: "The transcript of the Spring launch review with speakers and times." },
  },
  {
    id: "board", label: "Whiteboards", icon: LayoutGrid, tone: "amber", window: "Venue options", title: "A whiteboard in one sentence",
    text: "“Hey Lumi, put the venue options on a whiteboard.” Notes land in columns, and you can move them around like sticky notes.",
    shot: { name: "board", w: 1200, h: 1177, alt: "A whiteboard called Venue options with notes sorted into Options, Pros and Open questions." },
  },
  {
    id: "phone", label: "On your phone", icon: Smartphone, tone: "ink", window: "", title: "Read your meetings on your phone",
    text: "Scan a code once and read past meetings from your phone on the same Wi-Fi. Nothing goes through a server.",
    shot: { name: "phone", w: 560, h: 1115, alt: "The phone view of a meeting's summary with key points and decisions.", phone: true },
  },
];

function Picture({ step, eager = false }: { step: Step; eager?: boolean }) {
  if (step.shot.phone)
    return (
      <PhoneFrame className="mx-auto w-[min(290px,78%)] lg:w-[250px]">
        <PhoneScreen />
      </PhoneFrame>
    );
  return (
    <WindowFrame title={step.window}>
      <div className={cn(step.shot.name === "board" && "max-h-[560px] overflow-hidden")}>
        <Shot name={step.shot.name} alt={step.shot.alt} width={step.shot.w} height={step.shot.h} eager={eager} />
      </div>
    </WindowFrame>
  );
}

/**
 * What Lumi leaves you with. On a wide screen the picture stays put while the words scroll past it, and it
 * changes with each one. On a phone each step carries its own picture.
 */
export function Features() {
  const [active, setActive] = useState(0);
  const reduced = useReducedMotion();
  const refs = useRef<(HTMLLIElement | null)[]>([]);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i));
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);
  const step = STEPS[active]!;

  return (
    <section id="features" aria-labelledby="features-title" className="relative px-5 py-28 sm:py-36">
      <div className="mx-auto max-w-[1240px]">
        <Reveal className="max-w-[760px]">
          <p className="text-[15px] font-medium text-violet-brand">What you get</p>
          <h2 id="features-title" className="mt-4 text-title text-ink">
            The meeting, <em>already sorted.</em>
          </h2>
          <p className="mt-5 max-w-[34rem] text-[18px] leading-relaxed text-muted">Real screens from Lumi. The meetings in them are made up.</p>
        </Reveal>

        <div className="mt-16 grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.5fr)] lg:gap-16">
          <ol className="relative min-w-0 space-y-16 lg:space-y-0">
            {STEPS.map((s, i) => (
              <li
                key={s.id}
                ref={(el) => {
                  refs.current[i] = el;
                }}
                data-i={i}
                className={cn("story-step lg:flex lg:min-h-[62vh] lg:flex-col lg:justify-center", i !== active && "lg:opacity-35")}
              >
                <IconTile icon={s.icon} tone={s.tone} size={44} />
                <p className="mt-5 text-[14px] font-medium text-muted">
                  <span className="tabular-nums">0{i + 1}</span> · {s.label}
                </p>
                <h3 className="mt-2 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] text-ink">{s.title}</h3>
                <p className="mt-4 max-w-[28rem] text-[17px] leading-relaxed text-muted">{s.text}</p>
                <div className="mt-8 lg:hidden">
                  <Picture step={s} />
                </div>
              </li>
            ))}
          </ol>

          <div className="relative hidden lg:block">
            <div className="sticky top-[14vh] flex h-[72vh] items-center">
              <div className="pointer-events-none absolute -inset-16 rounded-full bg-[radial-gradient(closest-side,rgba(140,118,245,0.28),transparent)] blur-2xl" aria-hidden />
              <div className="relative w-full">
                <AnimatePresence mode="popLayout" initial={false}>
                  <m.div
                    key={step.id}
                    initial={reduced ? false : { opacity: 0, y: 30, scale: 0.97, rotateX: 6 }}
                    animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
                    exit={reduced ? undefined : { opacity: 0, y: -24, scale: 0.98, transition: { duration: 0.25 } }}
                    transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                    style={{ transformPerspective: 1400 }}
                  >
                    <Picture step={step} eager={active === 0} />
                  </m.div>
                </AnimatePresence>
                <div className="absolute -bottom-10 left-0 flex gap-1.5" aria-hidden>
                  {STEPS.map((s, i) => (
                    <span key={s.id} className={cn("h-1 rounded-full transition-all duration-500", i === active ? "w-8 bg-violet-brand" : "w-3 bg-fx/20")} />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
