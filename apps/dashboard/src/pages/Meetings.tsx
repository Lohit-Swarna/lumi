import { FormEvent, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bot, ChevronDown, ChevronRight, FlaskConical, Link2, Mic, MessageSquare, Trash2, Video } from "lucide-react";
import { ACTIVE, api, LANGUAGES, Meeting } from "../lib/api";
import { duration, when } from "../lib/format";
import { useEvents } from "../lib/useEvents";
import { Button, Card, cx, Empty, Field, inputCls, PlatformIcon, PlatformLabel, StatusPill, Toggle } from "../components/ui";

function guessPlatform(url: string) {
  const u = url.toLowerCase();
  if (/meet\.google\.com|^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(u.trim())) return "google_meet";
  if (/teams\.(microsoft|live)\.com/.test(u)) return "teams";
  return "";
}

function StartForm({ onStarted }: { onStarted: (m: Meeting) => void }) {
  const [url, setUrl] = useState("");
  const [botName, setBotName] = useState("Nova");
  const [language, setLanguage] = useState("");
  const [translateTo, setTranslateTo] = useState("");
  const [voice, setVoice] = useState(true);
  const [chat, setChat] = useState(true);
  const [postTr, setPostTr] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState<"" | "start" | "meet" | "teams">("");
  const [error, setError] = useState("");
  const platform = useMemo(() => guessPlatform(url), [url]);

  useEffect(() => { api.config().then((c) => setBotName((n) => (n === "Nova" ? c.default_bot_name : n))).catch(() => {}); }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(""); setBusy("start");
    try {
      onStarted(await api.start({ url, bot_name: botName, language, translate_to: translateTo, voice_replies: voice,
        chat_replies: chat, post_translations: postTr }));
      setUrl("");
    } catch (err) { setError((err as Error).message); } finally { setBusy(""); }
  }

  async function test(kind: "meet" | "teams") {
    setError(""); setBusy(kind);
    try { onStarted(await api.startTest(kind, botName)); } catch (err) { setError((err as Error).message); } finally { setBusy(""); }
  }

  return (
    <Card className="overflow-hidden">
      <div className="bg-gradient-to-br from-indigo-600 via-indigo-600 to-violet-600 px-6 py-6 text-white">
        <h1 className="text-xl font-semibold tracking-tight">Send your AI assistant to a meeting</h1>
        <p className="mt-1 max-w-2xl text-sm text-indigo-100">
          It joins as a participant, transcribes the call, answers when someone says
          “Hey {botName || "Nova"}”, searches the web with sources, and writes the minutes. Everything runs on your own server.
        </p>
      </div>
      <form onSubmit={submit} className="space-y-4 p-6">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
              {platform ? <PlatformIcon platform={platform} className="size-5" /> : <Link2 className="size-4 text-zinc-400" />}
            </span>
            <input className={cx(inputCls, "py-2.5 pl-10")} placeholder="https://meet.google.com/abc-defg-hij  or a Teams meeting link"
              value={url} onChange={(e) => setUrl(e.target.value)} required />
          </div>
          <input className={cx(inputCls, "sm:w-40")} value={botName} maxLength={60} onChange={(e) => setBotName(e.target.value)}
            aria-label="Assistant name" title="The name people use to call the assistant" />
          <Button type="submit" loading={busy === "start"} icon={<Bot className="size-4" />} className="py-2.5">Join meeting</Button>
        </div>
        {platform === "teams" && (
          <p className="text-xs text-amber-700">Teams support is experimental: the organizer’s tenant must allow anonymous join.</p>
        )}
        <button type="button" onClick={() => setAdvanced(!advanced)} className="flex items-center gap-1 text-sm text-zinc-600 hover:text-zinc-900">
          {advanced ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />} Options
        </button>
        {advanced && (
          <div className="grid gap-5 rounded-xl bg-zinc-50 p-4 sm:grid-cols-2">
            <Field label="Spoken language" hint="Auto-detect works for most meetings; fixing it improves accuracy.">
              <select className={inputCls} value={language} onChange={(e) => setLanguage(e.target.value)}>
                {LANGUAGES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
              </select>
            </Field>
            <Field label="Live translation" hint="Translates every line of the transcript as it arrives.">
              <select className={inputCls} value={translateTo} onChange={(e) => setTranslateTo(e.target.value)}>
                <option value="">Off</option>
                {LANGUAGES.slice(1).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
              </select>
            </Field>
            <Toggle checked={voice} onChange={setVoice} label="Answer out loud" hint="Speak answers into the call with Piper." />
            <Toggle checked={chat} onChange={setChat} label="Answer in meeting chat" hint="Post answers with clickable sources." />
            {translateTo && <Toggle checked={postTr} onChange={setPostTr} label="Post translations to chat" hint="Useful for multilingual calls." />}
          </div>
        )}
        {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        <div className="flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-4 text-sm text-zinc-500">
          <FlaskConical className="size-4" /> No meeting handy? Try the full pipeline in a built-in test room:
          <Button type="button" variant="outline" loading={busy === "meet"} onClick={() => test("meet")} className="px-3 py-1.5">Meet-style</Button>
          <Button type="button" variant="outline" loading={busy === "teams"} onClick={() => test("teams")} className="px-3 py-1.5">Teams-style</Button>
        </div>
      </form>
    </Card>
  );
}

function MeetingRow({ m, onDelete }: { m: Meeting; onDelete: (id: string) => void }) {
  const live = ACTIVE.includes(m.status);
  return (
    <Link to={`/meetings/${m.id}`} className="group flex items-center gap-4 px-5 py-4 transition hover:bg-zinc-50">
      <PlatformIcon platform={m.platform} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium text-zinc-900">{m.summary?.title && m.status === "ended" ? m.summary.title : m.title}</span>
          <StatusPill status={m.status} />
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-zinc-500">
          <PlatformLabel platform={m.platform} />
          <span>{when(m.created_at)}</span>
          {m.started_at && <span>{duration(m.started_at, m.ended_at)}</span>}
          <span className="inline-flex items-center gap-1"><Bot className="size-3" />{m.bot_name}</span>
          {m.voice_replies && <Mic className="size-3" />}
          {m.chat_replies && <MessageSquare className="size-3" />}
          {m.status === "failed" && <span className="truncate text-rose-600">{m.status_detail}</span>}
        </div>
      </div>
      {!live && (
        <button onClick={(e) => { e.preventDefault(); if (confirm("Delete this meeting and its transcript?")) onDelete(m.id); }}
          className="rounded-lg p-2 text-zinc-400 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100" title="Delete">
          <Trash2 className="size-4" />
        </button>
      )}
      <ChevronRight className="size-4 text-zinc-300 group-hover:text-zinc-500" />
    </Link>
  );
}

export default function MeetingsPage() {
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const nav = useNavigate();
  const load = () => api.meetings().then(setMeetings).catch(() => setMeetings([]));
  useEffect(() => { load(); }, []);
  useEvents("*", (e) => {
    if (e.type === "status" || e.type === "summary") load();
  });

  const live = (meetings ?? []).filter((m) => ACTIVE.includes(m.status));
  const past = (meetings ?? []).filter((m) => !ACTIVE.includes(m.status));

  return (
    <div className="mx-auto max-w-5xl space-y-8 p-4 sm:p-8">
      <StartForm onStarted={(m) => nav(`/meetings/${m.id}`)} />
      {live.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-500">Live now</h2>
          <Card className="divide-y divide-zinc-100">{live.map((m) => <MeetingRow key={m.id} m={m} onDelete={() => {}} />)}</Card>
        </section>
      )}
      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-500">History</h2>
        <Card className="divide-y divide-zinc-100">
          {meetings === null ? <div className="p-6 text-sm text-zinc-500">Loading…</div>
            : past.length === 0 ? (
              <Empty icon={<Video className="size-6" />} title="No meetings yet">
                Paste a meeting link above. Transcripts, answers and summaries will show up here.
              </Empty>
            ) : past.map((m) => <MeetingRow key={m.id} m={m} onDelete={(id) => api.remove(id).then(load)} />)}
        </Card>
      </section>
    </div>
  );
}
