import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft, Bot, CheckSquare, Download, ExternalLink, FileText, HelpCircle, Languages, Lightbulb, ListChecks,
  Loader2, MessageSquare, Mic, RefreshCw, Search, Send, Square, Users, Wand2,
} from "lucide-react";
import { ACTIVE, api, Interaction, MeetingDetail, Segment, Summary } from "../lib/api";
import { clock, duration, when } from "../lib/format";
import { LiveEvent, useEvents } from "../lib/useEvents";
import { Button, Card, Cited, cx, Empty, inputCls, PlatformIcon, PlatformLabel, Sources, StatusPill, Toggle } from "../components/ui";

type Tab = "transcript" | "answers" | "summary";

function upsert<T extends { id: number }>(list: T[], item: T) {
  const i = list.findIndex((x) => x.id === item.id);
  if (i === -1) return [...list, item];
  const next = list.slice(); next[i] = item; return next;
}

function TranscriptLine({ s, interactions }: { s: Segment; interactions: Interaction[] }) {
  const ai = s.source === "assistant";
  const it = ai ? interactions.find((i) => i.answer === s.text) : undefined;
  const initials = s.speaker.replace(/\(.*\)/, "").trim().slice(0, 1).toUpperCase() || "?";
  return (
    <div className={cx("flex gap-3 rounded-xl px-3 py-2.5", ai && "bg-indigo-50/70 ring-1 ring-indigo-100")}>
      <div className={cx("flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
        ai ? "bg-indigo-600 text-white" : s.source === "chat" ? "bg-sky-100 text-sky-700" : "bg-zinc-100 text-zinc-600")}>
        {ai ? <Bot className="size-4" /> : initials}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          <span className="font-medium text-zinc-800">{s.speaker}</span>
          {s.source === "chat" && <span className="inline-flex items-center gap-0.5"><MessageSquare className="size-3" />chat</span>}
          <span className="tabular-nums">{clock(s.offset_s)}</span>
          {s.language && s.source === "audio" && <span className="uppercase">{s.language}</span>}
        </div>
        <p className="mt-0.5 whitespace-pre-wrap text-[15px] leading-relaxed text-zinc-800">
          {it ? <Cited text={s.text} sources={it.sources} /> : s.text}
        </p>
        {s.translation && (
          <p className="mt-1 flex gap-1.5 text-sm italic text-zinc-500"><Languages className="mt-0.5 size-3.5 shrink-0" />{s.translation}</p>
        )}
        {it && <Sources sources={it.sources} />}
      </div>
    </div>
  );
}

function AnswerCard({ it }: { it: Interaction }) {
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 text-xs text-zinc-500">
        {it.channel === "voice" ? <Mic className="size-3.5" /> : it.channel === "chat" ? <MessageSquare className="size-3.5" /> : <HelpCircle className="size-3.5" />}
        <span>{it.asked_by || it.channel}</span><span>·</span><span>{when(it.created_at)}</span>
        {it.used_search && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700"><Search className="size-3" />web</span>}
        <span className="ml-auto tabular-nums">{(it.latency_ms / 1000).toFixed(1)}s</span>
      </div>
      <p className="mt-2 font-medium text-zinc-900">{it.question}</p>
      <p className="mt-1.5 text-[15px] leading-relaxed text-zinc-700"><Cited text={it.answer} sources={it.sources} /></p>
      <Sources sources={it.sources} />
    </Card>
  );
}

function SummaryView({ summary, notes, onRegenerate, busy, ended }: {
  summary: Summary | null; notes: string; onRegenerate: () => void; busy: boolean; ended: boolean;
}) {
  if (!summary) {
    return (
      <div className="space-y-4">
        {notes ? (
          <Card className="p-5"><div className="mb-2 flex items-center gap-2 text-sm font-semibold"><Lightbulb className="size-4 text-amber-500" />Running notes</div>
            <p className="whitespace-pre-wrap text-sm text-zinc-700">{notes}</p></Card>
        ) : null}
        <Empty icon={<FileText className="size-6" />} title={ended ? "No summary yet" : "The summary is written when the meeting ends"}>
          {ended ? <Button className="mt-3" onClick={onRegenerate} loading={busy}>Generate summary</Button>
            : "Running notes appear above as the meeting goes on. Type /summary in the meeting chat for a recap at any time."}
        </Empty>
      </div>
    );
  }
  const Section = ({ icon, title, items }: { icon: ReactNode; title: string; items: string[] }) =>
    items.length ? (
      <div><div className="mb-2 flex items-center gap-2 text-sm font-semibold text-zinc-800">{icon}{title}</div>
        <ul className="space-y-1.5 text-sm text-zinc-700">{items.map((x, i) => <li key={i} className="flex gap-2"><span className="mt-2 size-1 shrink-0 rounded-full bg-zinc-400" />{x}</li>)}</ul></div>
    ) : null;
  return (
    <Card className="space-y-6 p-6">
      <div className="flex items-start justify-between gap-4">
        <div><h3 className="text-lg font-semibold">{summary.title}</h3><p className="mt-2 text-[15px] leading-relaxed text-zinc-700">{summary.overview}</p></div>
        <Button variant="ghost" onClick={onRegenerate} loading={busy} icon={<RefreshCw className="size-4" />}>Regenerate</Button>
      </div>
      <Section icon={<Lightbulb className="size-4 text-amber-500" />} title="Key points" items={summary.key_points} />
      <Section icon={<CheckSquare className="size-4 text-emerald-600" />} title="Decisions" items={summary.decisions} />
      {summary.action_items.length > 0 && (
        <div><div className="mb-2 flex items-center gap-2 text-sm font-semibold"><ListChecks className="size-4 text-indigo-600" />Action items</div>
          <div className="overflow-hidden rounded-xl border border-zinc-200">
            <table className="w-full text-sm"><thead className="bg-zinc-50 text-left text-xs text-zinc-500"><tr><th className="px-3 py-2">Owner</th><th className="px-3 py-2">Task</th><th className="px-3 py-2">Due</th></tr></thead>
              <tbody>{summary.action_items.map((a, i) => <tr key={i} className="border-t border-zinc-100"><td className="px-3 py-2 font-medium">{a.owner || "—"}</td><td className="px-3 py-2">{a.task}</td><td className="px-3 py-2 text-zinc-500">{a.due || "—"}</td></tr>)}</tbody></table>
          </div></div>
      )}
      <Section icon={<HelpCircle className="size-4 text-rose-500" />} title="Open questions" items={summary.open_questions} />
    </Card>
  );
}

function Simulator({ id, name }: { id: string; name: string }) {
  const [say, setSay] = useState(`Hey ${name}, what is the latest version of Python?`);
  const [chat, setChat] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  async function run(body: { say?: string; chat?: string }, kind: string) {
    setBusy(kind); setErr("");
    try { await api.simulate(id, { ...body, sender: "Alex" }); if (kind === "chat") setChat(""); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  }
  return (
    <Card className="p-4">
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold"><Wand2 className="size-4 text-violet-600" />Test room controls</div>
      <p className="mb-3 text-xs text-zinc-500">Make a pretend participant “Alex” talk or chat. Their voice is synthesized and played into the call, so the bot hears it like a real person.</p>
      <div className="space-y-2">
        <div className="flex gap-2"><input className={inputCls} value={say} onChange={(e) => setSay(e.target.value)} placeholder="Something Alex says" />
          <Button variant="outline" loading={busy === "say"} onClick={() => run({ say }, "say")} icon={<Mic className="size-4" />}>Say</Button></div>
        <div className="flex gap-2"><input className={inputCls} value={chat} onChange={(e) => setChat(e.target.value)} placeholder={`/summary  or  @${name} who invented Linux?`} />
          <Button variant="outline" loading={busy === "chat"} onClick={() => run({ chat }, "chat")} icon={<MessageSquare className="size-4" />}>Chat</Button></div>
      </div>
      {err && <p className="mt-2 text-xs text-rose-600">{err}</p>}
    </Card>
  );
}

export default function MeetingPage() {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const [data, setData] = useState<MeetingDetail | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("transcript");
  const [thinking, setThinking] = useState<string>("");
  const [question, setQuestion] = useState("");
  const [broadcast, setBroadcast] = useState(false);
  const [asking, setAsking] = useState(false);
  const [summBusy, setSummBusy] = useState(false);
  const [follow, setFollow] = useState(true);
  const bottom = useRef<HTMLDivElement>(null);

  const load = useCallback(() => api.meeting(id).then(setData).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  const connected = useEvents(id, (e: LiveEvent) => {
    setData((d) => {
      if (!d) return d;
      switch (e.type) {
        case "status": return { ...d, meeting: e.data, live: ACTIVE.includes(e.data.status) };
        case "segment": case "segment_update": return { ...d, segments: upsert(d.segments, e.data) };
        case "interaction": setThinking(""); return { ...d, interactions: upsert(d.interactions, e.data) };
        case "summary": return { ...d, meeting: { ...d.meeting, summary: e.data } };
        case "notes": return { ...d, notes: e.data.notes };
        default: return d;
      }
    });
    if (e.type === "thinking") setThinking(e.data.question);
    if (e.type === "progress") setThinking(e.data.stage);
  });

  useEffect(() => { if (follow && tab === "transcript") bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" }); },
    [data?.segments.length, follow, tab]);

  const m = data?.meeting;
  const live = m ? ACTIVE.includes(m.status) : false;
  const speakers = useMemo(() => new Set((data?.segments ?? []).filter((s) => s.source !== "assistant").map((s) => s.speaker)).size, [data]);

  async function ask(e: FormEvent) {
    e.preventDefault();
    if (!question.trim()) return;
    setAsking(true);
    try { await api.ask(id, question, broadcast && live); setQuestion(""); setTab("answers"); load(); }
    catch (err) { alert((err as Error).message); } finally { setAsking(false); }
  }

  if (error) return <div className="p-8"><p className="text-rose-600">{error}</p><Link to="/" className="text-indigo-600">Back</Link></div>;
  if (!data || !m) return <div className="flex h-64 items-center justify-center text-zinc-400"><Loader2 className="size-6 animate-spin" /></div>;

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-8">
      <button onClick={() => nav("/")} className="mb-4 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-900"><ArrowLeft className="size-4" />All meetings</button>

      <Card className="mb-6 p-5">
        <div className="flex flex-wrap items-start gap-4">
          <PlatformIcon platform={m.platform} className="size-11" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-lg font-semibold">{m.summary?.title && m.status === "ended" ? m.summary.title : m.title}</h1>
              <StatusPill status={m.status} />
              {live && <span className={cx("text-xs", connected ? "text-emerald-600" : "text-zinc-400")}>{connected ? "● streaming" : "reconnecting…"}</span>}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-zinc-500">
              <PlatformLabel platform={m.platform} />
              <span className="inline-flex items-center gap-1"><Bot className="size-3.5" />{m.bot_name}</span>
              {m.started_at && <span>{when(m.started_at)} · {duration(m.started_at, m.ended_at)}</span>}
              <span className="inline-flex items-center gap-1"><Users className="size-3.5" />{speakers} {speakers === 1 ? "speaker" : "speakers"} heard</span>
              {m.translate_to && <span className="inline-flex items-center gap-1"><Languages className="size-3.5" />→ {m.translate_to}</span>}
              {!m.platform.startsWith("mock") && <a href={m.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-indigo-600"><ExternalLink className="size-3.5" />link</a>}
            </div>
            {m.status_detail && m.status !== "in_meeting" && (
              <p className={cx("mt-2 text-sm", m.status === "failed" ? "text-rose-600" : "text-zinc-600")}>{m.status_detail}</p>
            )}
            {m.status === "waiting_admission" && <p className="mt-1 text-sm text-amber-700">Admit “{m.bot_name}” from the meeting’s waiting room.</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {live && <Button variant="danger" icon={<Square className="size-4" />} onClick={() => api.stop(id)} disabled={m.status === "ending"}>Leave meeting</Button>}
            <div className="group relative">
              <Button variant="outline" icon={<Download className="size-4" />}>Export</Button>
              <div className="invisible absolute right-0 z-10 mt-1 w-44 rounded-xl border border-zinc-200 bg-white p-1 text-sm shadow-lg group-focus-within:visible group-hover:visible">
                {[["md", "Markdown (minutes)"], ["txt", "Plain text"], ["srt", "Subtitles (SRT)"], ["json", "JSON"]].map(([f, label]) => (
                  <a key={f} href={api.exportUrl(id, f)} className="block rounded-lg px-3 py-1.5 hover:bg-zinc-100">{label}</a>
                ))}
              </div>
            </div>
          </div>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0">
          <div className="mb-4 flex items-center gap-1 rounded-xl bg-zinc-100 p-1 text-sm">
            {([["transcript", `Transcript (${data.segments.length})`], ["answers", `Answers (${data.interactions.length})`], ["summary", "Summary"]] as [Tab, string][]).map(([t, label]) => (
              <button key={t} onClick={() => setTab(t)} className={cx("flex-1 rounded-lg px-3 py-1.5 font-medium transition", tab === t ? "bg-white shadow-sm" : "text-zinc-500 hover:text-zinc-800")}>{label}</button>
            ))}
          </div>

          {tab === "transcript" && (
            <Card className="p-2">
              {data.segments.length === 0 ? (
                <Empty icon={<Mic className="size-6" />} title={live ? "Listening…" : "No transcript"}>
                  {live ? `Lines appear here as people speak. Say “Hey ${m.bot_name}” followed by a question to get an answer.` : "Nothing was captured in this meeting."}
                </Empty>
              ) : (
                <div className="space-y-1">{data.segments.map((s) => <TranscriptLine key={s.id} s={s} interactions={data.interactions} />)}</div>
              )}
              {thinking && (
                <div className="m-2 flex items-center gap-2 rounded-xl bg-indigo-50 px-3 py-2 text-sm text-indigo-700"><Loader2 className="size-4 animate-spin" />{m.bot_name} is working on: {thinking}</div>
              )}
              <div ref={bottom} />
            </Card>
          )}
          {tab === "answers" && (
            <div className="space-y-3">
              {data.interactions.length === 0 ? <Card><Empty icon={<Search className="size-6" />} title="No questions yet">Questions asked by voice, in chat, or from this page appear here with their sources.</Empty></Card>
                : [...data.interactions].reverse().map((it) => <AnswerCard key={it.id} it={it} />)}
            </div>
          )}
          {tab === "summary" && (
            <SummaryView summary={m.summary} notes={data.notes} ended={!live} busy={summBusy}
              onRegenerate={async () => { setSummBusy(true); try { await api.regenerateSummary(id); await load(); } finally { setSummBusy(false); } }} />
          )}
        </div>

        <div className="space-y-4">
          <Card className="p-4">
            <form onSubmit={ask} className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold"><Search className="size-4 text-indigo-600" />Ask {m.bot_name}</div>
              <textarea className={cx(inputCls, "min-h-20 resize-none")} placeholder={live ? "Ask about the meeting or anything on the web…" : "Ask about this meeting…"}
                value={question} onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); (e.target as HTMLTextAreaElement).form?.requestSubmit(); } }} />
              {live && <Toggle checked={broadcast} onChange={setBroadcast} label="Answer in the meeting" hint="Off: only you see the answer." />}
              <Button type="submit" className="w-full" loading={asking} icon={<Send className="size-4" />}>Ask</Button>
            </form>
          </Card>
          {live && m.platform.startsWith("mock") && <Simulator id={id} name={m.bot_name} />}
          <Card className="p-4 text-sm text-zinc-600">
            <div className="mb-2 font-semibold text-zinc-800">In the meeting, people can</div>
            <ul className="space-y-1.5">
              <li>Say “<b>Hey {m.bot_name}</b>, …” and ask a question</li>
              <li>Type <code className="rounded bg-zinc-100 px-1">@{m.bot_name} question</code> in chat</li>
              <li><code className="rounded bg-zinc-100 px-1">/search</code>, <code className="rounded bg-zinc-100 px-1">/summary</code>, <code className="rounded bg-zinc-100 px-1">/translate es text</code></li>
            </ul>
          </Card>
          {live && (
            <label className="flex items-center gap-2 px-1 text-xs text-zinc-500"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />Auto-scroll transcript</label>
          )}
        </div>
      </div>
    </div>
  );
}
