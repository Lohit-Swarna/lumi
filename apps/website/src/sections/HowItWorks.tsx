import { Check, Languages, ListChecks } from "lucide-react";
import type { ReactNode } from "react";
import { AskButtons, Bubble } from "../components/Bubble";
import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";

function SetupVisual() {
  const rows = [
    { k: "Listening and transcription", done: true },
    { k: "Answers and summaries", done: true },
    { k: "Voice", done: false },
  ];
  return (
    <div className="w-full max-w-[300px] rounded-lg border border-line bg-surface-1 p-4 shadow-[var(--mm-shadow)]">
      <div className="flex items-center gap-3">
        <Mascot size={34} glow={false} state="thinking" />
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-fg">Getting Lumi ready</div>
          <div className="text-[11.5px] text-muted">One time only, about 5 minutes</div>
        </div>
      </div>
      <div className="mt-4 h-1 overflow-hidden rounded-full bg-surface-3" aria-hidden>
        <div className="h-full w-[72%] rounded-full bg-gradient-to-r from-violet to-blue" />
      </div>
      <ul className="mt-3.5 space-y-1.5 text-[12px]">
        {rows.map((r) => (
          <li key={r.k} className="flex items-center gap-2 text-muted">
            {r.done ? (
              <Check size={13} strokeWidth={2} className="text-ok" />
            ) : (
              <span className="mx-[3px] h-1.5 w-1.5 rounded-full bg-violet animate-pulse-soft" />
            )}
            <span className={r.done ? "text-fg" : undefined}>{r.k}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AskVisual() {
  return (
    <div className="flex w-full max-w-[300px] items-end justify-end gap-2.5">
      <Bubble tail="right" className="flex-1 p-3.5">
        <p className="text-[14px] font-medium tracking-[-0.01em] text-fg">Hey, can I join in?</p>
        <p className="mt-1 text-[11.5px] text-muted">Design review · Microsoft Teams</p>
        <div className="mt-3">
          <AskButtons size="sm" />
        </div>
      </Bubble>
      <Mascot state="asking" size={52} className="mb-1" />
    </div>
  );
}

function ResultVisual() {
  return (
    <div className="w-full max-w-[300px] space-y-2">
      <div className="rounded-lg border border-line bg-surface-1 p-3.5 shadow-[var(--mm-shadow)]">
        <p className="text-[12.5px] leading-snug text-fg">
          The venue holds 120 people
          <span className="ml-1 inline-flex h-4 min-w-4 items-center justify-center rounded-[4px] bg-violet-soft px-1 align-middle font-mono text-[10px] text-violet">
            1
          </span>
        </p>
        <p className="mt-1.5 text-[11px] text-faint">1 · venue website</p>
      </div>
      <div className="flex items-center gap-2.5 rounded-lg border border-line bg-surface-1 px-3.5 py-2.5 text-[12px] text-muted">
        <Languages size={14} strokeWidth={1.75} className="shrink-0 text-blue" />
        <span lang="es" className="truncate">
          El lugar tiene capacidad para 120 personas.
        </span>
      </div>
      <div className="flex items-center gap-2.5 rounded-lg border border-line bg-surface-1 px-3.5 py-2.5 text-[12px] text-muted">
        <ListChecks size={14} strokeWidth={1.75} className="shrink-0 text-ok" />
        <span className="truncate">
          <span className="text-fg">Sam</span> books the venue by Friday
        </span>
      </div>
    </div>
  );
}

const STEPS: { title: string; body: ReactNode; visual: ReactNode }[] = [
  {
    title: "Download, open, sign in",
    body: "Install it like any other app and sign in with Google, GitHub, Microsoft or Claude. On first launch Lumi sets itself up, once. There is nothing else to install.",
    visual: <SetupVisual />,
  },
  {
    title: "Join your meeting",
    body: (
      <>
        Lumi notices the call and asks, <span className="text-fg">&ldquo;Hey, can I join in?&rdquo;</span> One click
        and it joins as a participant named Lumi and says hello in the chat. Say no and it stays out.
      </>
    ),
    visual: <AskVisual />,
  },
  {
    title: "Get answers, docs and notes",
    body: (
      <>
        Say <span className="text-fg">&ldquo;Hey Lumi&rdquo;</span> to ask anything. It answers in writing with sources,
        drafts docs as you talk and shares a recap before the call ends.
      </>
    ),
    visual: <ResultVisual />,
  },
];

export function HowItWorks() {
  return (
    <Section id="how-it-works" className="border-t border-line">
      <SectionHeader id="how-it-works" eyebrow="How it works" title="Three steps. No setup.">
        Lumi is an app, not a project. Download it, open it, and it's ready for your next call.
      </SectionHeader>
      <ol className="mt-14 grid gap-4 lg:grid-cols-3">
        {STEPS.map((s, i) => (
          <Reveal as="li" key={s.title} delay={i * 0.06} className="card flex flex-col overflow-hidden">
            <div className="dot-grid flex min-h-[236px] items-center justify-center border-b border-line px-6 py-8">{s.visual}</div>
            <div className="p-6 sm:p-7">
              <span className="font-mono text-[11.5px] text-faint">{String(i + 1).padStart(2, "0")}</span>
              <h3 className="mt-2 text-[17px] font-semibold tracking-[-0.015em] text-fg">{s.title}</h3>
              <p className="mt-2 text-[14.5px] leading-relaxed text-muted text-pretty">{s.body}</p>
            </div>
          </Reveal>
        ))}
      </ol>
    </Section>
  );
}
