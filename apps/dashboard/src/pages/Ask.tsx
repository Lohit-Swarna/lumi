import { MessagesSquare, Quote, SearchX, Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MeetingSelect } from "../components/MeetingSelect";
import { useSlashMenu } from "../components/SlashMenu";
import { Page, PageHeader } from "../components/PageHeader";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import { Field, Textarea } from "../components/ui/input";
import { Select } from "../components/ui/select";
import { toast } from "../components/ui/toast";
import { useMeetings } from "../hooks/useMeetings";
import { api, isUnsupported } from "../lib/api";
import { parseAnswer } from "../lib/citations";
import { clock, when } from "../lib/format";
import { commandsFor, parseSlash, usageLine } from "../lib/slashCommands";
import type { MemoryAnswer, MemoryCitation } from "../lib/types";
import { cn } from "../lib/utils";

const RANGES = [
  { value: "", label: "Any time" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last year" },
];

/** Link to the moment a citation points at: the meeting page, transcript tab, at its timestamp. */
export function citationHref(c: Pick<MemoryCitation, "meeting_id" | "offset_s">): string {
  const t = typeof c.offset_s === "number" && Number.isFinite(c.offset_s) ? `&t=${Math.max(0, Math.floor(c.offset_s))}` : "";
  return `/meetings/${encodeURIComponent(c.meeting_id)}?tab=${t ? "transcript" : "notes"}${t}`;
}

/** True when Lumi found nothing to answer from. */
export function foundNothing(r: MemoryAnswer): boolean {
  return !r.citations?.length && (!r.answer?.trim() || /\b(found nothing|couldn't find|could not find|nothing (relevant|about))\b/i.test(r.answer));
}

function searchedText(s: MemoryAnswer["searched_meetings"]): string {
  const n = Array.isArray(s) ? s.length : typeof s === "number" ? s : 0;
  return n ? `Looked through ${n} meeting${n === 1 ? "" : "s"}` : "";
}

function CiteLink({ c, index }: { c?: MemoryCitation; index: number }) {
  if (!c) return <span className="mx-[1px] font-mono text-[10px] text-faint">[{index}]</span>;
  return (
    <Link
      to={citationHref(c)}
      aria-label={`Source ${index}: ${c.title}${typeof c.offset_s === "number" ? ` at ${clock(c.offset_s)}` : ""}`}
      className="mx-[1px] inline-flex h-[16px] min-w-[16px] -translate-y-[1px] items-center justify-center rounded-[4px] bg-violet-soft px-1 align-middle font-mono text-[10px] font-semibold leading-none text-violet no-underline transition-colors hover:bg-violet-strong hover:text-white"
    >
      {index}
    </Link>
  );
}

/** The answer text with [n] markers turned into links to the cited meeting moments. */
export function MemoryAnswerText({ result }: { result: MemoryAnswer }) {
  const byIndex = new Map((result.citations ?? []).map((c) => [c.index, c]));
  return (
    <div className="space-y-2 text-[14px] leading-[1.7] text-fg">
      {parseAnswer(result.answer).map((sentences, pi) => (
        <p key={pi}>
          {sentences.map((s, si) => (
            <span key={si}>
              {s.parts.map((p, i) => (p.type === "text" ? <span key={i}>{p.text}</span> : <CiteLink key={i} index={p.index} c={byIndex.get(p.index)} />))}{" "}
            </span>
          ))}
        </p>
      ))}
    </div>
  );
}

const MEMORY_COMMANDS = commandsFor("memory");

interface Asked {
  question: string;
  result: MemoryAnswer;
}

export default function AskPage() {
  const { meetings } = useMeetings();
  const [question, setQuestion] = useState("");
  const [meetingId, setMeetingId] = useState("");
  const [days, setDays] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<Asked[]>([]);
  const [unsupported, setUnsupported] = useState(false);
  const navigate = useNavigate();
  const slash = useSlashMenu({ value: question, setValue: setQuestion, commands: MEMORY_COMMANDS });

  async function ask(e: FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q) return;
    const cmd = parseSlash(q, MEMORY_COMMANDS);
    if (cmd?.command.name === "search") {
      if (cmd.arg) navigate(`/search?q=${encodeURIComponent(cmd.arg)}`);
      else toast.info(`Type ${usageLine(cmd.command)}`, cmd.command.description);
      return;
    }
    if (cmd?.command.name === "help") {
      toast.info("Commands here", MEMORY_COMMANDS.map((c) => `${usageLine(c)}: ${c.description}`).join(". "));
      setQuestion("");
      return;
    }
    setBusy(true);
    try {
      const result = await api.askMemory({ question: q, ...(meetingId ? { meeting_ids: [meetingId] } : {}), ...(days ? { days: Number(days) } : {}) });
      setHistory((h) => [{ question: q, result: { ...result, citations: result.citations ?? [] } }, ...h].slice(0, 20));
      setQuestion("");
    } catch (err) {
      if (isUnsupported(err)) setUnsupported(true);
      else toast.error("Couldn't search your meetings", err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page>
      <PageHeader title="Ask your meetings" description="Ask about anything that was said, decided or promised. Lumi answers only from your meetings and shows where it found each point." />

      <Card className="p-4">
        <form onSubmit={ask} className="space-y-3">
          <Field label="Your question">
            {(id) => (
              <div className="relative">
                <Textarea
                  id={id}
                  placeholder="What did we decide about the retention period? Type / for commands"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  {...slash.inputProps}
                  onKeyDown={(e) => {
                    if (slash.onKeyDown(e)) return;
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      (e.target as HTMLTextAreaElement).form?.requestSubmit();
                    }
                  }}
                />
                {slash.menu}
              </div>
            )}
          </Field>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <div className="text-[12.5px] font-medium">Meeting</div>
              <MeetingSelect className="w-64" meetings={meetings ?? []} value={meetingId} onChange={setMeetingId} allLabel="All meetings" />
            </div>
            <div className="space-y-1.5">
              <div className="text-[12.5px] font-medium">When</div>
              <Select aria-label="Time range" className="w-40" value={days} onValueChange={setDays} options={RANGES} />
            </div>
            <Button type="submit" variant="primary" className="ml-auto" icon={<Send />} loading={busy} disabled={!question.trim()}>Ask</Button>
          </div>
        </form>
      </Card>

      <div className="mt-6 space-y-4" aria-live="polite">
        {unsupported && (
          <Card><EmptyState icon={<MessagesSquare />} title="This needs a newer Lumi server">Update the server to ask questions across your past meetings.</EmptyState></Card>
        )}
        {!unsupported && history.length === 0 && (
          <Card>
            <EmptyState icon={<MessagesSquare />} title="Ask anything about past meetings">
              For example: “Who is benchmarking the vector index?” or “What did Northwind ask for?”
            </EmptyState>
          </Card>
        )}
        {history.map((h, i) => (
          <Card key={`${history.length - i}`} className={cn("overflow-hidden", i > 0 && "opacity-90")}>
            <div className="border-b border-line px-5 py-3">
              <div className="text-[12px] text-muted">You asked</div>
              <h2 className="mt-0.5 text-[14px] font-medium">{h.question}</h2>
            </div>
            {foundNothing(h.result) ? (
              <EmptyState compact icon={<SearchX />} title="Lumi found nothing about that">
                {h.result.answer?.trim() && !/found nothing/i.test(h.result.answer) ? h.result.answer : "Try other words, a wider time range, or all meetings."}
              </EmptyState>
            ) : (
              <div className="space-y-4 px-5 py-4">
                <MemoryAnswerText result={h.result} />
                {h.result.citations.length > 0 && (
                  <ol className="space-y-1.5 border-t border-line pt-3" aria-label="Where Lumi found it">
                    {h.result.citations.map((c) => (
                      <li key={c.index}>
                        <Link to={citationHref(c)} className="group flex gap-3 rounded-sm px-2 py-1.5 transition-colors hover:bg-hover">
                          <span className="mt-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] bg-violet-soft px-1 font-mono text-[10.5px] font-semibold text-violet">{c.index}</span>
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-baseline gap-x-2 text-[12.5px]">
                              <span className="font-medium text-fg group-hover:underline">{c.title || "Meeting"}</span>
                              {c.date && <span className="text-muted">{when(c.date)}</span>}
                              {typeof c.offset_s === "number" && <span className="tabular-nums text-faint">at {clock(c.offset_s)}</span>}
                            </span>
                            {c.quote && <span className="mt-0.5 flex gap-1.5 text-[12.5px] leading-relaxed text-muted"><Quote className="mt-[3px] size-3 shrink-0" aria-hidden />{c.quote}</span>}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ol>
                )}
                {searchedText(h.result.searched_meetings) && <p className="text-[11.5px] text-faint">{searchedText(h.result.searched_meetings)}</p>}
              </div>
            )}
          </Card>
        ))}
      </div>
    </Page>
  );
}
