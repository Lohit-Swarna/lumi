import {
  Activity,
  AudioLines,
  BookOpenText,
  Brain,
  Languages,
  ListChecks,
  MessagesSquare,
  type LucideIcon,
  Radio,
  Search,
  ShieldCheck,
} from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "../components/ui/Badge";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { cn } from "../lib/cn";

interface Feature {
  icon: LucideIcon;
  title: string;
  body: ReactNode;
  tag?: string;
  wide?: ReactNode;
}

function SourcesVisual() {
  const rows = [
    { n: 1, t: "Status of Python versions", d: "devguide.python.org", s: 0.89 },
    { n: 2, t: "Download Python", d: "python.org", s: 0.84 },
    { n: 3, t: "PEP 790: Python 3.15 Release Schedule", d: "peps.python.org", s: 0.77 },
  ];
  return (
    <ol className="mt-6 space-y-1.5" aria-label="Example of ranked sources">
      {rows.map((r) => (
        <li key={r.n} className="flex items-center gap-3 rounded-sm border border-line bg-surface-2 px-3 py-2 text-[12.5px]">
          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] bg-violet-soft font-mono text-[10.5px] text-violet">
            {r.n}
          </span>
          <span className="min-w-0 flex-1 truncate text-fg">{r.t}</span>
          <span className="hidden shrink-0 text-faint sm:inline">{r.d}</span>
          <span className="hidden h-1 w-14 shrink-0 overflow-hidden rounded-full bg-surface-3 sm:block" aria-hidden>
            <span className="block h-full rounded-full bg-blue" style={{ width: `${r.s * 100}%` }} />
          </span>
        </li>
      ))}
    </ol>
  );
}

function PolicyVisual() {
  const opts = [
    { k: "Auto", d: "answers in the call" },
    { k: "Suggest", d: "you approve first" },
    { k: "Silent", d: "notes only" },
  ];
  return (
    <div className="mt-6 grid grid-cols-3 gap-1 rounded-md border border-line bg-surface-2 p-1" aria-label="The three response policies">
      {opts.map((o, i) => (
        <div
          key={o.k}
          className={cn(
            "rounded-sm px-2 py-2.5 text-center",
            i === 1 ? "border border-line-strong bg-surface-1 shadow-[var(--mm-shadow)]" : "border border-transparent",
          )}
        >
          <div className={cn("text-[13px] font-medium", i === 1 ? "text-fg" : "text-muted")}>{o.k}</div>
          <div className="mt-0.5 text-[11.5px] text-faint">{o.d}</div>
        </div>
      ))}
    </div>
  );
}

const FEATURES: Feature[] = [
  {
    icon: Search,
    title: "Private web research, with sources",
    body: "When a question needs current facts, Nova searches through your own SearXNG instance, reads the top pages and answers with numbered citations you can open.",
    wide: <SourcesVisual />,
  },
  {
    icon: ShieldCheck,
    title: "Response policies",
    body: "Decide how forward the assistant is: answer on its own, suggest answers for your approval, or never interrupt and only take notes.",
    wide: <PolicyVisual />,
  },
  {
    icon: Radio,
    title: "Joins meetings",
    body: "Google Meet first. Use the Chrome extension in your own tab, or let Nova ask to join as a participant.",
    tag: "Teams: experimental",
  },
  {
    icon: AudioLines,
    title: "Live transcription",
    body: "faster-whisper transcribes the call as it happens, in 99 languages with automatic detection.",
  },
  {
    icon: MessagesSquare,
    title: "Answers when addressed",
    body: "\u201cHey Nova\u201d or \u201cNova, \u2026\u201d starts a question. Passing mentions of the name are ignored.",
  },
  {
    icon: BookOpenText,
    title: "Speaks and chats",
    body: "A short spoken reply through Piper, and the full answer with links in the meeting chat.",
  },
  {
    icon: Languages,
    title: "Translation",
    body: "Translate every line live, or on request: \u201cNova, translate that into Hindi.\u201d",
  },
  {
    icon: ListChecks,
    title: "Transcripts and minutes",
    body: "Summary, decisions, action items with owners. Export to Markdown, text, SRT or JSON.",
  },
  {
    icon: Brain,
    title: "Meeting memory",
    body: "Rolling notes keep long calls in context. Ask what was decided, during or after the meeting.",
  },
  {
    icon: Activity,
    title: "Agent activity you can inspect",
    body: "Every step, from transcription to search to voice, is logged with timings in the dashboard.",
  },
];

function FeatureCard({ f, className }: { f: Feature; className?: string }) {
  const Icon = f.icon;
  return (
    <div
      className={cn(
        "group relative flex h-full bg-bg p-5 transition-colors duration-200 hover:bg-surface-1 sm:flex-col sm:p-7",
        f.wide ? "flex-col" : "gap-4",
        className,
      )}
    >
      <div className={cn("flex items-center justify-between gap-3", !f.wide && "shrink-0 self-start sm:shrink sm:self-auto")}>
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-line bg-surface-1 text-violet transition-colors duration-200 group-hover:border-line-strong">
          <Icon size={16} strokeWidth={1.75} />
        </span>
        {f.tag && (
          <span className="hidden sm:block">
            <Badge tone="warn">{f.tag}</Badge>
          </span>
        )}
      </div>
      <div className="min-w-0">
        <h3 className={cn("text-[15.5px] font-semibold tracking-[-0.015em] text-fg sm:mt-5", f.wide ? "mt-5" : "mt-1")}>
          {f.title}
        </h3>
        <p className="mt-2 text-[14px] leading-relaxed text-muted text-pretty">{f.body}</p>
        {f.tag && <Badge tone="warn" className="mt-3 sm:hidden">{f.tag}</Badge>}
        {f.wide}
      </div>
    </div>
  );
}

export function Features() {
  const wide = FEATURES.filter((f) => f.wide);
  const rest = FEATURES.filter((f) => !f.wide);
  return (
    <Section id="features">
      <SectionHeader id="features" eyebrow="Features" title="Everything a good note-taker does. And it can look things up.">
        One assistant that listens, answers with evidence and writes the minutes, built from open components you can
        read, run and replace.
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
