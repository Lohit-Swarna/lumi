import { Brain, Globe, Languages, ListChecks, MessagesSquare, MonitorSmartphone, type LucideIcon } from "lucide-react";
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

function SourcesVisual() {
  const rows = [
    { n: 1, t: "Time zone in Tokyo, Japan", d: "timeanddate.com" },
    { n: 2, t: "Daylight saving time in Berlin", d: "timeanddate.com" },
  ];
  return (
    <div className="mt-6 rounded-md border border-line bg-surface-1 p-4">
      <p className="text-[13px] leading-relaxed text-fg">
        9 am in Berlin is 5 pm in Tokyo
        <Cite n={1} />. From the end of March it's 4 pm, when Berlin moves its clocks forward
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
  );
}

function Cite({ n }: { n: number }) {
  return (
    <span className="ml-0.5 inline-flex h-4 min-w-4 -translate-y-px items-center justify-center rounded-[4px] bg-violet-soft px-1 align-middle font-mono text-[10px] text-violet">
      {n}
    </span>
  );
}

function TranslateVisual() {
  const lines = [
    { who: "Lena", text: "Can we move the launch to Thursday?", es: "¿Podemos mover el lanzamiento al jueves?" },
    { who: "Sam", text: "Yes, if the email is ready by Wednesday.", es: "Sí, si el correo está listo el miércoles." },
  ];
  return (
    <ul className="mt-6 space-y-3 rounded-md border border-line bg-surface-1 p-4">
      {lines.map((l) => (
        <li key={l.who} className="text-[13px]">
          <span className="mr-2 font-medium text-fg">{l.who}</span>
          <span className="text-muted">{l.text}</span>
          <p lang="es" className="mt-1 border-l border-blue/50 pl-2.5 text-[12.5px] text-fg">
            {l.es}
          </p>
        </li>
      ))}
    </ul>
  );
}

const FEATURES: Feature[] = [
  {
    icon: Globe,
    title: "Looks things up, and shows where",
    body: (
      <>
        Say <span className="text-fg">&ldquo;Hey Lumi&rdquo;</span> and ask. When the answer needs the web, Lumi searches,
        reads the pages and answers with numbered sources you can open.
      </>
    ),
    visual: <SourcesVisual />,
  },
  {
    icon: Languages,
    title: "Live translation",
    body: "Follow a call in another language as it happens, line by line, or ask Lumi to translate what someone just said.",
    visual: <TranslateVisual />,
  },
  {
    icon: MessagesSquare,
    title: "Answers when you call it",
    body: "\u201cHey Lumi\u201d starts a question. Otherwise it stays out of the way, even when someone just mentions its name.",
  },
  {
    icon: ListChecks,
    title: "Notes that write themselves",
    body: "A summary, the decisions and the action items with owners, ready the moment the meeting ends.",
  },
  {
    icon: Brain,
    title: "Remembers what was said",
    body: "\u201cHey Lumi, what did we decide about the venue?\u201d Ask during the call or days later.",
  },
  {
    icon: MonitorSmartphone,
    title: "Works with the apps you use",
    body: "Google Meet, Microsoft Teams and Zoom, on your own computer. Lumi can join Meet and Teams as a visible participant; on your computer it listens to any meeting app.",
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
        Lumi listens, looks things up when you ask, translates and keeps the notes, so you can stay in the conversation.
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
