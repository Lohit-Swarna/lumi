import {
  BookOpenText,
  Brain,
  CalendarPlus,
  FileText,
  Globe,
  History,
  Languages,
  ListChecks,
  Mail,
  MessagesSquare,
  MicOff,
  Monitor,
  Send,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { cn } from "../lib/cn";

interface Feature {
  icon: LucideIcon;
  title: string;
  body: ReactNode;
  visual?: ReactNode;
}

/** The four answers Lumi offers before it searches the web. */
export const SEARCH_CHOICES = ["Allow once", "This meeting", "Always", "Don't"] as const;

function AskFirstVisual() {
  const rows = [
    { n: 1, t: "Venue guide: Lisbon conference halls", d: "visitlisboa.com" },
    { n: 2, t: "Hall capacities and floor plans", d: "venue website" },
  ];
  return (
    <div className="mt-6 space-y-2.5">
      <div className="rounded-md border border-line bg-surface-1 p-4" aria-label="Example question before a web search">
        <p className="text-[12.5px] text-muted">
          Priya asked: <span className="text-fg">&ldquo;How many people fit in the Lisbon venue?&rdquo;</span>
        </p>
        <p className="mt-1 text-[13px] font-medium text-fg">Can I search the web for this?</p>
        <div className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {SEARCH_CHOICES.map((c, i) => (
            <span
              key={c}
              className={cn(
                "inline-flex h-7 items-center justify-center rounded-sm border px-2 text-[12px]",
                i === 1 ? "border-violet/40 bg-violet-soft text-fg" : "border-line text-muted",
              )}
            >
              {c}
            </span>
          ))}
        </div>
      </div>
      <div className="rounded-md border border-line bg-surface-1 p-4">
        <p className="text-[13px] leading-relaxed text-fg">
          The main hall seats 120 people
          <Cite n={1} />, and the terrace takes 40 more for the reception
          <Cite n={2} />.
        </p>
        <ol className="mt-3 space-y-1.5 border-t border-line pt-3" aria-label="Example sources">
          {rows.map((r) => (
            <li key={r.n} className="flex items-center gap-2.5 text-[12px]">
              <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border border-line font-mono text-[10px] text-muted">
                {r.n}
              </span>
              <span className="min-w-0 flex-1 truncate text-fg">{r.t}</span>
              <span className="hidden shrink-0 text-faint sm:inline">{r.d}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function Cite({ n }: { n: number }) {
  return (
    <span className="ml-0.5 inline-flex h-4 min-w-4 -translate-y-px items-center justify-center rounded-[4px] bg-violet-soft px-1 align-middle font-mono text-[10px] text-violet">
      {n}
    </span>
  );
}

function DocVisual() {
  const notes = [
    { t: "Lisbon", c: "bg-[color-mix(in_oklab,var(--mm-amber)_24%,var(--mm-surface-2))]" },
    { t: "Porto", c: "bg-[color-mix(in_oklab,var(--mm-amber)_24%,var(--mm-surface-2))]" },
    { t: "Book by Friday?", c: "bg-[color-mix(in_oklab,var(--mm-blue)_22%,var(--mm-surface-2))]" },
  ];
  return (
    <div className="mt-6 grid gap-2.5 sm:grid-cols-[1.25fr_1fr]">
      <div className="rounded-md border border-line bg-surface-1 p-4" aria-label="Example doc being drafted">
        <div className="flex items-center justify-between gap-2 text-[11.5px]">
          <span className="font-medium text-fg">Offsite plan</span>
          <span className="inline-flex items-center gap-1.5 text-violet">
            <span className="h-1.5 w-1.5 rounded-full bg-violet animate-pulse-soft" aria-hidden />
            drafting
          </span>
        </div>
        <ul className="mt-3 space-y-1.5 text-[12.5px] text-muted">
          <li>
            <span className="text-fg">When:</span> the second week of May
          </li>
          <li>
            <span className="text-fg">Where:</span> Lisbon or Porto, decide Friday
          </li>
          <li>
            <span className="text-fg">Next:</span> Sam checks two venues
          </li>
          <li aria-hidden className="h-2 w-2/3 rounded-full bg-surface-3" />
        </ul>
      </div>
      <div className="rounded-md border border-line bg-surface-1 p-3" aria-label="Example whiteboard">
        <div className="text-[11.5px] font-medium text-fg">Options</div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {notes.map((n) => (
            <span key={n.t} className={cn("rounded-[4px] px-2 py-1.5 text-[11.5px] text-fg shadow-[var(--mm-shadow)]", n.c)}>
              {n.t}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export const FEATURES: Feature[] = [
  {
    icon: FileText,
    title: "Builds docs and whiteboards while you talk",
    body: (
      <>
        Say <span className="text-fg">&ldquo;Lumi, draft a plan for the offsite&rdquo;</span> and the doc takes shape from
        what was said. Ask for a whiteboard and the ideas land on sticky notes. Edit both, during the call or after.
      </>
    ),
    visual: <DocVisual />,
  },
  {
    icon: Globe,
    title: "Asks before it searches the web",
    body: (
      <>
        Say <span className="text-fg">&ldquo;Hey Lumi&rdquo;</span> and ask. When the answer needs the web, Lumi checks with
        you first, then reads the pages and answers with numbered sources you can open.
      </>
    ),
    visual: <AskFirstVisual />,
  },
  {
    icon: UserRound,
    title: "Joins as its own participant",
    body: "On Google Meet, Microsoft Teams and Zoom, Lumi joins under its own name, Lumi, and says hello in the chat. With other apps it listens on your computer.",
  },
  {
    icon: MessagesSquare,
    title: "Answers in writing",
    body: "Answers land in the meeting chat, with sources, so nobody has to stop talking. Want to hear them too? Turn on spoken answers.",
  },
  {
    icon: Monitor,
    title: "Describes the shared screen",
    body: "\u201cLumi, what's on the screen?\u201d Lumi looks at what's being shared and says what's there: the slide, the chart, the numbers. It keeps the words, not the picture.",
  },
  {
    icon: History,
    title: "Remembers the people you meet",
    body: "Meeting the same people again? Lumi brings back what you decided and what's still open from your last meetings with them. You can turn this off.",
  },
  {
    icon: MicOff,
    title: "\u201cLumi, stop listening\u201d",
    body: "Anyone in the call can say it. Lumi stops right away, says so in the chat and leaves. You can bring it back with one click.",
  },
  {
    icon: ListChecks,
    title: "Notes and action items, live",
    body: "Notes, decisions and action items with owners build up as you talk. Change anything and Lumi keeps your edits.",
  },
  {
    icon: Send,
    title: "A recap before the call ends",
    body: "\u201cLumi, share a recap.\u201d The notes so far and the action items land in the chat while everyone is still there.",
  },
  {
    icon: Mail,
    title: "Recap by your own email",
    body: "One click opens an email to everyone who was there, ready in your own Gmail or Outlook. You check it and send it. Lumi never sends mail for you.",
  },
  {
    icon: BookOpenText,
    title: "A page for every meeting",
    body: "Notes, transcript with who said what, action items, docs and whiteboards in one place. Search across all of them, edit, and export.",
  },
  {
    icon: Brain,
    title: "Ask your past meetings",
    body: "\u201cWhat did we decide about the venue?\u201d Ask days later. Lumi answers from your meetings and shows where it heard it.",
  },
  {
    icon: CalendarPlus,
    title: "Add it from your calendar",
    body: "Sign in with Google or Microsoft and Lumi sees your upcoming meetings. Pick, one by one: Lumi asks you, joins by itself, or skips it.",
  },
  {
    icon: Languages,
    title: "Live translation",
    body: "Follow a call in another language line by line, or ask Lumi to translate what someone just said.",
  },
];

function FeatureCard({ f, className }: { f: Feature; className?: string }) {
  const Icon = f.icon;
  return (
    <div className={cn("group flex h-full flex-col bg-bg p-6 transition-colors duration-200 hover:bg-surface-1/60 sm:p-7", className)}>
      <span className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-line bg-surface-1 text-violet transition-colors duration-200 group-hover:border-line-strong">
        <Icon size={16} strokeWidth={1.75} />
      </span>
      <h3 className="mt-5 text-[16px] font-semibold tracking-[-0.015em] text-fg">{f.title}</h3>
      <p className="mt-2 text-[14px] leading-relaxed text-muted text-pretty">{f.body}</p>
      {f.visual}
    </div>
  );
}

export function Features() {
  const wide = FEATURES.filter((f) => f.visual);
  const rest = FEATURES.filter((f) => !f.visual);
  return (
    <Section id="features" className="border-t border-line">
      <SectionHeader id="features" eyebrow="What Lumi does" title="A colleague who never misses a word.">
        Lumi joins your call as its own participant, answers in writing, builds docs while you talk, describes the shared
        screen when asked and keeps the notes, so you can stay in the conversation.
      </SectionHeader>
      <Reveal className="mt-14 overflow-hidden rounded-lg border border-line">
        <div className="grid gap-px bg-line md:grid-cols-2">
          {wide.map((f) => (
            <FeatureCard key={f.title} f={f} />
          ))}
        </div>
        <div className="grid gap-px border-t border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
          {rest.map((f) => (
            <FeatureCard key={f.title} f={f} />
          ))}
        </div>
      </Reveal>
    </Section>
  );
}
