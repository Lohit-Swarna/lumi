import * as Tabs from "@radix-ui/react-tabs";
import {
  AudioLines,
  Check,
  CircleDashed,
  Ear,
  FileText,
  Globe,
  Hand,
  ListChecks,
  MessageSquareText,
  Minus,
  Pause,
  Play,
  RotateCcw,
  Search,
  SkipForward,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AskButtons, Bubble } from "../components/Bubble";
import { Mascot } from "../components/Mascot";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { cn } from "../lib/cn";
import { useReducedMotion } from "../lib/useReducedMotion";
import { CitedText, SourceCard } from "./parts";
import {
  APPROVAL_CHOICES,
  MEETING,
  PRESET_LIST,
  SPEAKERS,
  STAGES,
  buildScript,
  currentSpeaker,
  formatOffset,
  initialState,
  lumiMood,
  stateAt,
  visibleAnswer,
  type DemoState,
  type Lang,
  type StageId,
  type StageStatus,
} from "./script";
import { usePlayer } from "./usePlayer";

const STAGE_ICONS: Record<StageId, LucideIcon> = {
  ask: Hand,
  listen: AudioLines,
  doc: FileText,
  wake: Ear,
  research: Globe,
  answer: MessageSquareText,
  notes: ListChecks,
};

const LANGS: { id: Lang; label: string; lang?: string }[] = [
  { id: "off", label: "Off" },
  { id: "es", label: "Español", lang: "es" },
  { id: "hi", label: "हिन्दी", lang: "hi" },
];

type Tab = "research" | "answer" | "doc" | "summary";

/* ------------------------------------------------------------------------------------------------ */

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: { id: T; label: string; lang?: string }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex rounded-md border border-line bg-surface-2 p-0.5", className)}>
      {options.map((o) => {
        const active = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={active}
            lang={o.lang}
            onClick={() => onChange(o.id)}
            className={cn(
              "h-7 whitespace-nowrap rounded-sm px-2.5 text-[12.5px] transition-colors duration-150",
              active ? "bg-surface-1 text-fg shadow-[var(--mm-shadow)] ring-1 ring-line-strong" : "text-muted hover:text-fg",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function StatusDot({ status }: { status: StageStatus }) {
  if (status === "done") return <Check size={11} strokeWidth={2.5} />;
  if (status === "skipped") return <Minus size={11} strokeWidth={2.5} />;
  if (status === "active") return <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse-soft" />;
  return <CircleDashed size={11} strokeWidth={2} />;
}

function Pipeline({ stages }: { stages: DemoState["stages"] }) {
  return (
    <ol aria-label="What Lumi is doing" className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4 lg:grid-cols-7">
      {STAGES.map((s) => {
        const st = stages[s.id];
        const Icon = STAGE_ICONS[s.id];
        return (
          <li
            key={s.id}
            className={cn(
              "relative bg-surface-1 px-4 py-3.5 transition-colors duration-300",
              st.status === "active" && "bg-surface-2",
            )}
            aria-label={`${s.label}: ${st.status}${st.detail ? `, ${st.detail}` : ""}`}
          >
            {st.status === "active" && <span aria-hidden className="absolute inset-x-0 top-0 h-px bg-violet" />}
            <div className="flex items-center justify-between gap-2">
              <span
                className={cn(
                  "flex items-center gap-2 text-[13px] font-medium transition-colors duration-300",
                  st.status === "idle" ? "text-faint" : st.status === "skipped" ? "text-muted" : "text-fg",
                )}
              >
                <Icon
                  size={15}
                  strokeWidth={1.75}
                  className={cn(
                    "transition-colors duration-300",
                    st.status === "active" ? "text-violet" : st.status === "done" ? "text-fg" : "text-faint",
                  )}
                />
                {s.label}
              </span>
              <span
                className={cn(
                  "inline-flex h-4 w-4 items-center justify-center rounded-full",
                  st.status === "done" && "bg-ok/15 text-ok",
                  st.status === "active" && "text-violet",
                  st.status === "skipped" && "text-faint",
                  st.status === "idle" && "text-faint",
                )}
                aria-hidden
              >
                <StatusDot status={st.status} />
              </span>
            </div>
            <div className="mt-1.5 truncate text-[11.5px] text-faint">{st.detail || s.hint}</div>
          </li>
        );
      })}
    </ol>
  );
}

function Avatar({ name, speaking, mood }: { name: string; speaking: boolean; mood?: ReturnType<typeof lumiMood> }) {
  const sp = SPEAKERS[name]!;
  return (
    <div className="flex flex-col items-center gap-1.5">
      <span
        className={cn(
          "relative inline-flex h-10 w-10 items-center justify-center rounded-full text-[12px] font-medium text-fg transition-shadow duration-300",
          speaking && !sp.ai ? "shadow-[0_0_0_2px_var(--mm-bg),0_0_0_4px_var(--mm-violet)]" : "",
        )}
        style={
          sp.ai
            ? undefined
            : {
                background: `color-mix(in oklab, hsl(${sp.hue} 60% 60%) 22%, var(--mm-surface-3))`,
                boxShadow: speaking ? undefined : `inset 0 0 0 1px color-mix(in oklab, hsl(${sp.hue} 60% 60%) 30%, transparent)`,
              }
        }
        aria-hidden
      >
        {sp.ai ? <Mascot size={40} glow={false} state={mood ?? "listening"} /> : sp.initials}
      </span>
      <span className={cn("text-[11.5px]", speaking ? "text-fg" : "text-muted")}>
        {sp.name}
        {sp.ai && <span className="text-faint"> (AI)</span>}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ */

export default function DemoApp() {
  const reduced = useReducedMotion();
  const [presetId, setPresetId] = useState(PRESET_LIST[0]!.id);
  const [lang, setLang] = useState<Lang>("off");
  const [tab, setTab] = useState<Tab>("research");
  const [selectedSource, setSelectedSource] = useState<number | null>(null);
  const [declined, setDeclined] = useState(false);

  const script = useMemo(() => buildScript(presetId), [presetId]);
  const player = usePlayer(script.duration);
  const state = useMemo(
    () => (player.status === "idle" ? initialState() : stateAt(script, player.t)),
    [script, player.t, player.status],
  );
  const answer = visibleAnswer(state, player.t);
  const speaker = player.status === "idle" ? null : currentSpeaker(script, player.t);
  const mood = player.status === "idle" ? "idle" : lumiMood(script, player.t);

  // Changing the question restarts the scripted call.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSelectedSource(null);
    setDeclined(false);
    player.restart();
  }, [presetId]);

  // Follow Lumi with the right-hand tab while it plays.
  useEffect(() => {
    if (player.status === "playing" || player.status === "finished") setTab(state.focus);
  }, [state.focus, player.status]);

  // Keep the newest transcript line in view, inside the transcript box only (never scroll the page).
  const transcriptRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: reduced ? "auto" : "smooth" });
  }, [state.segments.length, lang, reduced]);

  const sourcesRef = useRef<HTMLDivElement>(null);
  const selectSource = (n: number) => {
    setSelectedSource(n);
    const card = sourcesRef.current?.querySelector<HTMLElement>(`[data-source="${n}"]`);
    const box = card?.closest<HTMLElement>("[data-scroll]");
    if (card && box) {
      // scroll the panel (never the page) just enough to show the card
      const c = card.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      const delta = c.top < b.top + 12 ? c.top - b.top - 12 : c.bottom > b.bottom - 12 ? c.bottom - b.bottom + 12 : 0;
      if (delta) box.scrollBy({ top: delta, behavior: reduced ? "auto" : "smooth" });
    }
    card?.focus({ preventScroll: true });
  };

  const play = () => {
    setDeclined(false);
    player.play();
  };
  const join = () => player.seek(script.joinAt);
  const decline = () => {
    player.reset();
    setDeclined(true);
  };

  const playing = player.status === "playing";
  const progress = script.duration ? player.t / script.duration : 0;
  const preset = script.preset;
  const asking = player.status !== "idle" && state.presence === "asking";

  return (
    <div className="card overflow-hidden shadow-[var(--mm-shadow)]">
      {/* toolbar */}
      <div className="flex flex-col gap-3 border-b border-line px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={playing ? player.pause : play}
            aria-label={playing ? "Pause the simulated call" : player.status === "finished" ? "Replay the simulated call" : "Play the simulated call"}
            className="min-w-[92px]"
          >
            {playing ? <Pause size={14} strokeWidth={2} /> : <Play size={14} strokeWidth={2} />}
            {playing ? "Pause" : player.status === "finished" ? "Replay" : player.status === "paused" ? "Resume" : "Play"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setDeclined(false);
              player.restart();
            }}
            aria-label="Restart from the beginning"
            title="Restart"
          >
            <RotateCcw size={14} strokeWidth={1.75} />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={player.skipToEnd}
            aria-label="Skip to the end"
            title="Skip to the end"
            disabled={player.status === "finished"}
          >
            <SkipForward size={14} strokeWidth={1.75} />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-faint">Translate transcript</span>
          <Segmented label="Translate transcript" value={lang} options={LANGS} onChange={setLang} />
        </div>
      </div>

      {/* presets */}
      <div className="flex items-center gap-3 overflow-x-auto border-b border-line px-4 py-2.5 scrollbar-thin">
        <span className="shrink-0 text-[12px] text-faint">Question</span>
        <div role="group" aria-label="Choose the question asked in the call" className="flex gap-1.5">
          {PRESET_LIST.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === presetId}
              onClick={() => setPresetId(p.id)}
              className={cn(
                "h-7 shrink-0 rounded-sm border px-2.5 text-[12.5px] transition-colors duration-150",
                p.id === presetId ? "border-violet/40 bg-violet-soft text-fg" : "border-line text-muted hover:border-line-strong hover:text-fg",
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="border-b border-line">
        <Pipeline stages={state.stages} />
      </div>

      <div className="grid lg:grid-cols-[1.05fr_1fr]">
        {/* call */}
        <div className="flex min-w-0 flex-col border-b border-line lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between gap-3 px-5 pt-4">
            <div className="min-w-0">
              <div className="truncate text-[13.5px] font-medium text-fg">
                {MEETING.title} <span className="font-normal text-faint">· {MEETING.app}</span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-muted">
                <span
                  className={cn("h-1.5 w-1.5 rounded-full", playing && state.presence === "joined" ? "bg-violet animate-pulse-soft" : "bg-line-strong")}
                  aria-hidden
                />
                {player.status === "idle"
                  ? declined
                    ? "Lumi stayed out of this meeting"
                    : "Press Play to start the simulated call"
                  : player.status === "finished"
                    ? "Meeting ended"
                    : state.presence === "asking"
                      ? "Lumi is asking to join"
                      : "Lumi is listening and taking notes"}
              </div>
            </div>
            <Badge tone="neutral" className="shrink-0">
              Simulated
            </Badge>
          </div>
          <div className="flex justify-between gap-2 px-5 pb-4 pt-5 sm:justify-start sm:gap-6">
            {Object.keys(SPEAKERS).map((n) =>
              SPEAKERS[n]!.ai && state.presence !== "joined" ? (
                <div key={n} className="flex flex-col items-center gap-1.5" aria-hidden>
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-dashed border-line-strong" />
                  <span className="text-[11.5px] text-faint">Not in call</span>
                </div>
              ) : (
                <Avatar key={n} name={n} speaking={speaker === n} mood={mood} />
              ),
            )}
          </div>
          <div
            ref={transcriptRef}
            className="scrollbar-thin relative h-[320px] overflow-y-auto border-t border-line px-5 py-4 [mask-image:linear-gradient(to_bottom,transparent,black_20px)] sm:h-[350px]"
            aria-live="polite"
            aria-label="Simulated transcript"
            tabIndex={0}
          >
            {player.status === "idle" ? (
              <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
                <Mascot size={56} state="idle" />
                <p className="max-w-[320px] text-[13.5px] leading-relaxed text-muted">
                  {declined ? (
                    <>Okay, Lumi stayed out of this one. Nothing was heard or saved.</>
                  ) : (
                    <>
                      A scripted call. Lumi notices the meeting, asks to join, then handles{" "}
                      <span className="text-fg">&ldquo;{preset.question}&rdquo;</span>
                    </>
                  )}
                </p>
                <Button size="sm" variant="secondary" onClick={play}>
                  <Play size={14} strokeWidth={2} /> {declined ? "Play again" : "Play"}
                </Button>
              </div>
            ) : asking ? (
              <div className="flex h-full flex-col items-center justify-center gap-3">
                <div className="flex items-end gap-3">
                  <m.div
                    initial={reduced ? false : { opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <Bubble tail="right" className="w-[236px] p-3.5">
                      <p className="text-[14px] font-medium tracking-[-0.01em] text-fg">Hey, can I join in?</p>
                      <p className="mt-1 text-[11.5px] text-muted">
                        {MEETING.title} · {MEETING.app}
                      </p>
                      <div className="mt-3">
                        <AskButtons size="sm" onJoin={join} onDecline={decline} />
                      </div>
                    </Bubble>
                  </m.div>
                  <Mascot size={60} state="asking" className="mb-1" />
                </div>
                <p className="text-[12px] text-faint">Choose, or the demo presses Join for you.</p>
              </div>
            ) : (
              <ul className="space-y-3.5">
                <AnimatePresence initial={false}>
                  {state.segments.map((s) => {
                    const sp = SPEAKERS[s.speaker]!;
                    const translation = lang !== "off" ? s.translations[lang] : null;
                    return (
                      <m.li
                        key={s.id}
                        initial={reduced ? false : { opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                        className="grid grid-cols-[44px_1fr] gap-x-3"
                      >
                        <span className="pt-[3px] font-mono text-[11px] text-faint">{formatOffset(s.offset)}</span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-[12px]">
                            <span className={cn("font-medium", sp.ai ? "text-violet" : "text-fg")}>{sp.name}</span>
                            {s.addressed && <Badge tone="violet">asked Lumi</Badge>}
                            {s.asksForDoc && <Badge tone="violet">asked for a doc</Badge>}
                            {s.intro && <span className="text-faint">says hello in the chat</span>}
                            {sp.ai && !s.intro && <span className="text-faint">in the chat</span>}
                          </div>
                          <p className={cn("mt-0.5 text-[14px] leading-relaxed", s.addressed || sp.ai ? "text-fg" : "text-muted")}>
                            {s.text}
                          </p>
                          {translation && (
                            <p lang={lang} className="mt-1 border-l border-line-strong pl-2.5 text-[13px] leading-relaxed text-muted">
                              <span className="mr-1.5 font-mono text-[10.5px] uppercase text-faint">{lang}</span>
                              {translation}
                            </p>
                          )}
                        </div>
                      </m.li>
                    );
                  })}
                </AnimatePresence>
              </ul>
            )}
          </div>
        </div>

        {/* Lumi's panel */}
        <Tabs.Root value={tab} onValueChange={(v) => setTab(v as Tab)} className="flex min-w-0 flex-col">
          <Tabs.List aria-label="What Lumi shows you" className="flex items-center gap-5 border-b border-line px-5">
            {(
              [
                ["research", "Look-up"],
                ["answer", "Answer"],
                ["doc", "Doc"],
                ["summary", "Notes"],
              ] as const
            ).map(([id, label]) => (
              <Tabs.Trigger
                key={id}
                value={id}
                className={cn(
                  "-mb-px border-b py-3 text-[13px] transition-colors duration-150",
                  "data-[state=active]:border-fg data-[state=active]:text-fg data-[state=inactive]:border-transparent data-[state=inactive]:text-muted hover:text-fg",
                )}
              >
                {label}
                {id === "summary" && state.summary && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-violet align-middle" />}
                {id === "doc" && state.doc?.status === "drafting" && (
                  <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-violet align-middle animate-pulse-soft" />
                )}
              </Tabs.Trigger>
            ))}
          </Tabs.List>

          <div className="relative h-[420px] sm:h-[472px]">
            <Tabs.Content value="research" className="scrollbar-thin absolute inset-0 overflow-y-auto p-5 outline-none" data-scroll>
              <ResearchPanel state={state} />
            </Tabs.Content>
            <Tabs.Content value="answer" className="scrollbar-thin absolute inset-0 overflow-y-auto p-5 outline-none" data-scroll>
              <div ref={sourcesRef}>
                {!state.answer ? (
                  <Empty>The answer appears here once Lumi has what it needs.</Empty>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex items-center gap-2 text-[13px] font-medium text-fg">
                        <Mascot size={20} glow={false} state={answer.done ? "idle" : "thinking"} /> Lumi
                      </span>
                      {answer.done && state.answer.sources.length > 0 && (
                        <Badge tone="ok">{state.answer.sources.length} sources</Badge>
                      )}
                      {answer.done && state.answer.sources.length === 0 && <Badge>From the meeting</Badge>}
                      {state.posted && <Badge tone="blue">Posted in the chat</Badge>}
                    </div>
                    <p className="mt-3 text-[15px] leading-relaxed text-fg">
                      <CitedText text={answer.text} onCite={selectSource} available={state.answer.sources.map((s) => s.index)} />
                      {!answer.done && <span aria-hidden className="ml-0.5 inline-block h-4 w-[2px] translate-y-[3px] bg-violet animate-blink" />}
                    </p>
                    {answer.done && state.answer.sources.length > 0 && (
                      <div className="mt-6 space-y-2">
                        <div className="text-[12px] text-faint">Sources (click a number above to jump to it)</div>
                        {state.answer.sources.map((s) => (
                          <SourceCard key={s.index} source={s} selected={selectedSource === s.index} />
                        ))}
                      </div>
                    )}
                    {answer.done && (
                      <p className="mt-5 text-[11.5px] leading-relaxed text-faint">
                        Scripted example. In a real meeting Lumi looks things up at the moment you ask, so answers and
                        sources reflect that day.
                      </p>
                    )}
                  </>
                )}
              </div>
            </Tabs.Content>
            <Tabs.Content value="doc" className="scrollbar-thin absolute inset-0 overflow-y-auto p-5 outline-none" data-scroll>
              <DocPanel state={state} />
            </Tabs.Content>
            <Tabs.Content value="summary" className="scrollbar-thin absolute inset-0 overflow-y-auto p-5 outline-none" data-scroll>
              <SummaryPanel state={state} />
            </Tabs.Content>
          </div>
        </Tabs.Root>
      </div>

      {/* footer: honesty label + progress */}
      <div className="relative flex flex-col gap-1 border-t border-line px-4 py-3 text-[12px] text-muted sm:flex-row sm:items-center sm:justify-between">
        <span>Simulated demo. Nothing is recorded and no audio leaves your browser.</span>
        <span className="font-mono text-faint">
          {(player.t / 1000).toFixed(1)}s / {(script.duration / 1000).toFixed(1)}s
        </span>
        <span
          aria-hidden
          className="absolute left-0 top-[-1px] h-px bg-violet transition-[width] duration-100 ease-linear"
          style={{ width: `${progress * 100}%` }}
        />
      </div>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="flex h-full min-h-[200px] items-center justify-center text-center text-[13.5px] text-muted">{children}</div>;
}

function ResearchPanel({ state }: { state: DemoState }) {
  const research = state.stages.research;
  if (research.status === "skipped")
    return (
      <Empty>
        <span className="max-w-[320px]">
          No web search for this one. Lumi heard{" "}
          <span className="text-fg">{state.stages.wake.detail}</span>, so it answers from the meeting itself.
        </span>
      </Empty>
    );
  if (!state.query && !state.approval) return <Empty>When a question needs the web, Lumi asks you first, then its search shows up here.</Empty>;
  return (
    <div>
      {state.approval && <ApprovalCard approval={state.approval} />}
      {state.query && (
      <>
      <div className="flex items-center gap-2 rounded-md border border-line bg-surface-2 px-3 py-2">
        <Search size={14} strokeWidth={1.75} className="shrink-0 text-faint" />
        <span className="min-w-0 truncate text-[13px] text-fg">{state.query}</span>
        <span className="ml-auto shrink-0 text-[11px] text-faint">web search</span>
      </div>
      {state.results.length === 0 ? (
        <div className="mt-4 space-y-2" aria-label="Searching">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-12 rounded-md bg-surface-2 animate-pulse-soft" />
          ))}
        </div>
      ) : (
        <ol className="mt-4 space-y-1.5" aria-label="Search results, most relevant first">
          {state.results.map((r, i) => (
            <m.li
              key={r.title}
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.3, delay: i * 0.06 }}
              className="flex items-center gap-3 rounded-md border border-line px-3 py-2.5"
            >
              <span className="w-4 shrink-0 text-right font-mono text-[11px] text-faint">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] text-fg">{r.title}</div>
                <div className="truncate text-[11.5px] text-faint">{r.domain}</div>
              </div>
              <div className="hidden w-16 shrink-0 sm:block" aria-hidden>
                <div className="h-1 overflow-hidden rounded-full bg-surface-3">
                  <div className="h-full rounded-full bg-blue" style={{ width: `${r.score * 100}%` }} />
                </div>
              </div>
              {r.read && state.stages.research.status === "done" ? (
                <Badge tone="violet" className="w-11 justify-center">read</Badge>
              ) : (
                <span className="w-11 shrink-0" />
              )}
            </m.li>
          ))}
        </ol>
      )}
      {research.status === "done" && (
        <p className="mt-4 text-[12px] text-faint">
          Lumi opens and reads the best pages, not just the snippets, and answers from what they say.
        </p>
      )}
      </>
      )}
    </div>
  );
}

function ApprovalCard({ approval }: { approval: NonNullable<DemoState["approval"]> }) {
  const chosen = APPROVAL_CHOICES.find((c) => c.decision === approval.decision);
  return (
    <div className="mb-4 rounded-md border border-violet/40 bg-surface-1 p-3.5" aria-label="Lumi asks before searching the web">
      <div className="flex items-center justify-between gap-2 text-[11.5px]">
        <span className="flex items-center gap-1.5 font-medium text-violet">
          <Globe size={13} strokeWidth={1.75} /> Web search
        </span>
        <span className="text-faint">{chosen ? `You chose \u201c${chosen.label}\u201d` : "Waiting for your OK"}</span>
      </div>
      <p className="mt-2 text-[13px] text-muted">
        {approval.asker} asked: <span className="text-fg">&ldquo;{approval.question}&rdquo;</span>
      </p>
      <p className="mt-0.5 text-[13.5px] font-medium text-fg">Can I search the web for this?</p>
      <div className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {APPROVAL_CHOICES.map((c) => (
          <span
            key={c.decision}
            className={cn(
              "inline-flex h-7 items-center justify-center rounded-sm border px-2 text-[12px] transition-colors duration-200",
              approval.decision === c.decision ? "border-violet/50 bg-violet-soft text-fg" : "border-line text-muted",
              approval.decision && approval.decision !== c.decision && "opacity-50",
            )}
          >
            {c.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function DocPanel({ state }: { state: DemoState }) {
  const d = state.doc;
  if (!d) return <Empty>Ask Lumi for a doc or a whiteboard and it takes shape here while people talk.</Empty>;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-2 text-[13px] font-medium text-fg">
          <FileText size={15} strokeWidth={1.75} className="text-violet" /> {d.title}
        </span>
        {d.status === "drafting" ? <Badge tone="violet">Drafting</Badge> : <Badge tone="ok">Ready</Badge>}
      </div>
      <ul className="mt-4 space-y-2 text-[14px] leading-relaxed">
        <AnimatePresence initial={false}>
          {d.lines.map((line) => (
            <m.li
              key={line}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3 }}
              className={cn("flex gap-2", line.startsWith("Open:") ? "text-muted" : "text-fg")}
            >
              <span aria-hidden className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-faint" />
              {line}
            </m.li>
          ))}
        </AnimatePresence>
      </ul>
      {d.status === "drafting" && <span aria-hidden className="mt-2 inline-block h-4 w-[2px] bg-violet animate-blink" />}
      <p className="mt-6 text-[11.5px] leading-relaxed text-faint">
        The doc lives on the meeting's page in Lumi. Edit it during the call or after; Lumi keeps what you wrote.
      </p>
    </div>
  );
}

function SummaryPanel({ state }: { state: DemoState }) {
  const s = state.summary;
  if (!s) return <Empty>A summary, decisions and action items appear here when the meeting ends.</Empty>;
  return (
    <div className="space-y-5 text-[13.5px]">
      <div>
        <h4 className="text-[12px] font-medium text-faint">Overview</h4>
        <p className="mt-1.5 leading-relaxed text-fg">{s.overview}</p>
      </div>
      <div>
        <h4 className="text-[12px] font-medium text-faint">Decisions</h4>
        <ul className="mt-1.5 space-y-1">
          {s.decisions.map((d) => (
            <li key={d} className="flex gap-2 text-fg">
              <Check size={15} strokeWidth={1.75} className="mt-0.5 shrink-0 text-ok" />
              {d}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h4 className="text-[12px] font-medium text-faint">Action items</h4>
        <table className="mt-2 w-full border-separate border-spacing-0 text-left text-[13px]">
          <thead className="sr-only">
            <tr>
              <th>Owner</th>
              <th>Task</th>
              <th>Due</th>
            </tr>
          </thead>
          <tbody>
            {s.actionItems.map((a) => (
              <tr key={a.task}>
                <td className="w-16 border-t border-line py-2 pr-3 align-top font-medium text-fg">{a.owner}</td>
                <td className="border-t border-line py-2 pr-3 align-top text-muted">{a.task}</td>
                <td className="whitespace-nowrap border-t border-line py-2 text-right align-top font-mono text-[11.5px] text-faint">{a.due}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {s.openQuestions.length > 0 && (
        <div>
          <h4 className="text-[12px] font-medium text-faint">Open questions</h4>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted marker:text-faint">
            {s.openQuestions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
        </div>
      )}
      {state.recapShared && (
        <p className="flex items-center gap-2 text-[12.5px] text-muted">
          <Check size={14} strokeWidth={1.75} className="shrink-0 text-ok" />A recap went to the chat before the call ended.
        </p>
      )}
      <p className="text-[11.5px] text-faint">Edit or export the meeting's page any time, or ask Lumi about it later.</p>
    </div>
  );
}
