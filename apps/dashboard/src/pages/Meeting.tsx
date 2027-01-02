import {
  ArrowDown,
  Check,
  ChevronLeft,
  ExternalLink,
  FileText,
  Info,
  Languages,
  ListChecks,
  Loader2,
  LogOut,
  MessageSquare,
  Mic,
  Monitor,
  NotebookPen,
  Send,
  ScrollText,
  Search as SearchIcon,
  Sparkles,
  StickyNote,
  TriangleAlert,
  UserRoundX,
  Users,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AnswerCard, AnswerText, CitationLegend, SourceList } from "../components/Answer";
import { ActivityRailItem } from "../components/ActivityRow";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useSlashMenu } from "../components/SlashMenu";
import { ErrorState } from "../components/ErrorState";
import { ActionItemsPanel } from "../components/meeting/ActionItemsPanel";
import { ArtifactsPanel } from "../components/meeting/ArtifactsPanel";
import { writeRecapEmail } from "../components/meeting/EmailRecap";
import { ShareMenu } from "../components/meeting/ShareMenu";
import { NotesPanel } from "../components/meeting/NotesPanel";
import { RecapHero } from "../components/meeting/RecapHero";
import { SharePanel } from "../components/meeting/SharePanel";
import { Avatar, ModeBadge, PlatformIcon, speakerColor, StatusBadge } from "../components/meeting-bits";
import { Page } from "../components/PageHeader";
import { ToolApprovalCard } from "../components/ToolApprovalCard";
import { Badge, Dot } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardHeader } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import { Input, Textarea } from "../components/ui/input";
import { Skeleton } from "../components/ui/skeleton";
import { SwitchRow } from "../components/ui/switch";
import { Count, Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { toast } from "../components/ui/toast";
import { Tooltip } from "../components/ui/tooltip";
import { useMeetings } from "../hooks/useMeetings";
import { useNow } from "../hooks/useNow";
import { stillPending, useToolApprovals } from "../hooks/useToolApprovals";
import { api, isUnsupported } from "../lib/api";
import { useEvents } from "../lib/events";
import { recapText } from "../lib/exporters";
import { clock, duration, languageName, meetingTitle, ms, platformLabel, when } from "../lib/format";
import { initialLiveState, liveMeetingReducer, participantsOf, pendingSuggestions } from "../lib/meetingReducer";
import type { MeetingNotice } from "../lib/notices";
import type { Interaction, Segment } from "../lib/types";
import { commandsFor, parseSlash, usageLine } from "../lib/slashCommands";
import { cn, copyText } from "../lib/utils";

const POLICY_LABEL = { auto: "Answers automatically", suggest: "Suggests for approval", silent: "Never interrupts" } as const;

function ScreenLine({ s, flash }: { s: Segment; flash?: boolean }) {
  return (
    <motion.li
      id={`seg-${s.id}`}
      data-offset={s.offset_s}
      data-source="screen"
      layout="position"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn("my-1 flex scroll-mt-24 gap-3 rounded-sm border border-blue/25 bg-blue-soft px-3 py-2", flash && "ring-2 ring-[var(--mm-ring)]")}
    >
      <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-1 text-blue" aria-hidden><Monitor className="size-3.5" /></span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2 text-[12px]">
          <span className="font-medium text-blue">On the screen</span>
          <span className="tabular-nums text-faint">{clock(s.offset_s)}</span>
        </div>
        <p className="mt-0.5 whitespace-pre-wrap text-[13px] leading-relaxed text-fg">{s.text}</p>
      </div>
    </motion.li>
  );
}

function Notices({ notices }: { notices: MeetingNotice[] }) {
  if (!notices.length) return null;
  return (
    <ul aria-label="Call updates" className="mb-4 space-y-1.5">
      {notices.map((n) => (
        <li key={`${n.kind}-${n.at}`} className={cn("flex items-start gap-2 rounded-sm border px-3 py-1.5 text-[12.5px]", n.tone === "warn" ? "border-warn/30 text-warn" : "border-line text-muted")}>
          {n.tone === "warn" ? <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />}
          <span>{n.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** The text with every match of `q` marked (case-insensitive). */
function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig"));
  return <>{parts.map((p, i) => (i % 2 ? <mark key={i} className="rounded-[3px] bg-violet-soft px-0.5 text-fg ring-1 ring-violet/30">{p}</mark> : p))}</>;
}

function TranscriptLine({ s, botName, flash, q = "" }: { s: Segment; botName: string; flash?: boolean; q?: string }) {
  if (s.source === "screen") return <ScreenLine s={s} flash={flash} />;
  const ai = s.source === "assistant";
  return (
    <motion.li
      id={`seg-${s.id}`}
      data-offset={s.offset_s}
      layout="position"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className={cn("group flex scroll-mt-24 gap-3 rounded-sm px-3 py-2", ai && "bg-violet-soft", flash && "ring-2 ring-[var(--mm-ring)]")}
    >
      <Avatar name={s.speaker} assistant={ai} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2 text-[12px]">
          <span className="font-medium" style={{ color: ai ? "var(--mm-violet)" : speakerColor(s.speaker) }}>{ai ? botName : s.speaker || "Participant"}</span>
          {s.source === "chat" && <span className="inline-flex items-center gap-1 text-muted"><MessageSquare className="size-3" aria-hidden />chat</span>}
          {ai && <span className="text-muted">assistant</span>}
          <span className="tabular-nums text-faint">{clock(s.offset_s)}</span>
          {s.language && s.translation && <span className="font-mono text-[10.5px] uppercase text-faint">{s.language}</span>}
        </div>
        <p className="mt-0.5 whitespace-pre-wrap text-[13.5px] leading-relaxed text-fg"><Highlight text={s.text} q={q} /></p>
        {s.translation && (
          <p className="mt-1 flex gap-1.5 text-[12.5px] leading-relaxed text-muted">
            <Languages className="mt-[3px] size-3 shrink-0 text-blue" aria-label="Translation" />
            <Highlight text={s.translation} q={q} />
          </p>
        )}
      </div>
    </motion.li>
  );
}

function SuggestionCard({ it, meetingId, onDecided }: { it: Interaction; meetingId: string; onDecided: (it: Interaction) => void }) {
  const [busy, setBusy] = useState<"" | "chat" | "voice" | "dismiss">("");
  const [active, setActive] = useState<number | null>(null);
  async function act(kind: "chat" | "voice" | "dismiss") {
    setBusy(kind);
    try {
      const r = kind === "dismiss" ? await api.dismiss(meetingId, it.id) : await api.approve(meetingId, it.id, { chat: true, voice: kind === "voice" });
      onDecided(r);
      toast.success(kind === "dismiss" ? "Suggestion dismissed" : kind === "voice" ? "Posted to chat and spoken" : "Posted to the meeting chat");
    } catch (e) {
      toast.error(isUnsupported(e) ? "This server can't approve suggestions yet" : "Couldn't update the suggestion", e);
    } finally {
      setBusy("");
    }
  }
  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, marginBottom: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className="overflow-hidden rounded-md border border-violet/35 bg-surface-1 shadow-[0_0_0_3px_var(--mm-violet-soft)]"
    >
      <div className="flex items-center gap-2 border-b border-line px-4 py-2">
        <Sparkles className="size-3.5 text-violet" aria-hidden />
        <span className="text-[12px] font-medium text-violet">Suggested answer</span>
        <span className="text-[12px] text-muted">waiting for your approval</span>
        <span className="ml-auto flex items-center gap-2">
          {it.used_search && <Badge tone="blue">Web</Badge>}
          {it.latency_ms > 0 && <span className="text-[11.5px] tabular-nums text-faint">{ms(it.latency_ms)}</span>}
        </span>
      </div>
      <div className="px-4 py-3">
        <div className="text-[12px] text-muted">{it.asked_by || "Someone"} asked</div>
        <h3 className="mt-0.5 text-[13.5px] font-medium">{it.question}</h3>
        <AnswerText className="mt-2" answer={it.answer} sources={it.sources} active={active} onHover={setActive} />
        {it.sources.length > 0 && <div className="mt-2"><SourceList sources={it.sources} active={active} onHover={setActive} compact /></div>}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line bg-surface-2/50 px-4 py-2.5">
        <Button size="sm" variant="primary" icon={<MessageSquare />} loading={busy === "chat"} disabled={!!busy} onClick={() => act("chat")}>Approve to chat</Button>
        <Button size="sm" variant="outline" icon={<Volume2 />} loading={busy === "voice"} disabled={!!busy} onClick={() => act("voice")}>Approve with voice</Button>
        <Button size="sm" variant="ghost" icon={<X />} loading={busy === "dismiss"} disabled={!!busy} onClick={() => act("dismiss")} className="ml-auto">Dismiss</Button>
      </div>
    </motion.article>
  );
}

function RecordingIndicator({ startedAt }: { startedAt: string | null }) {
  const now = useNow(1000);
  const secs = startedAt ? (now - new Date(startedAt).getTime()) / 1000 : 0;
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-[5px] border border-bad/30 bg-[color-mix(in_oklab,var(--mm-red)_10%,transparent)] px-2 text-[11.5px] font-medium text-bad" role="status" aria-label={`Recording, ${clock(secs)}`}>
      <span className="relative flex size-2 items-center justify-center"><span className="live-ring size-2 rounded-full bg-bad text-bad" /></span>
      REC <span className="tabular-nums">{clock(secs)}</span>
    </span>
  );
}

function SpeakingBar({ text, botName }: { text: string; botName: string }) {
  return (
    <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mb-4 flex items-center gap-3 rounded-md border border-line bg-surface-1 px-4 py-2.5" role="status">
      <span className="flex h-4 items-end gap-[3px]" aria-hidden>
        {[0, 1, 2, 3].map((i) => <span key={i} className="eq-bar h-4 w-[3px] rounded-full bg-violet" style={{ animationDelay: `${i * 0.13}s` }} />)}
      </span>
      <span className="text-[12.5px] font-medium text-fg">{botName} is speaking</span>
      <span className="truncate text-[12.5px] text-muted">{text.replace(/\s*\[\d+\]/g, "")}</span>
    </motion.div>
  );
}

function AskBox({ id, live, botName, onAnswered, onStop }: { id: string; live: boolean; botName: string; onAnswered: (it: Interaction | undefined) => void; onStop: () => void }) {
  const [q, setQ] = useState("");
  const [broadcast, setBroadcast] = useState(false);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const commands = useMemo(() => commandsFor("meeting", live), [live]);
  const slash = useSlashMenu({ value: q, setValue: setQ, commands });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const text = q.trim();
    if (!text) return;
    const cmd = parseSlash(text, commands);
    // the app does these itself: search every meeting, write the email in your mail, leave the call
    if (cmd?.command.name === "search" && cmd.arg) {
      navigate(`/search?q=${encodeURIComponent(cmd.arg)}`);
      return;
    }
    if (cmd?.command.name === "recap") {
      setBusy(true);
      if (await writeRecapEmail(id)) setQ("");
      setBusy(false);
      return;
    }
    if (cmd?.command.name === "stop") {
      setQ("");
      onStop();
      return;
    }
    if (cmd?.command.needsArg && !cmd.arg) {
      toast.info(`Type ${usageLine(cmd.command)}`, cmd.command.example ? `For example: ${cmd.command.example}` : cmd.command.description);
      return;
    }
    setBusy(true);
    try {
      const r = await api.ask(id, text, broadcast && live);
      setQ("");
      onAnswered(r.interaction);
    } catch (err) {
      toast.error("Couldn't ask Lumi", err);
    } finally {
      setBusy(false);
    }
  }
  const ideas = live ? ["What have we decided so far?", "What did I miss?"] : ["What did we decide?", "Who is doing what?", "What's still open?"];
  return (
    <Card>
      <CardHeader title={`Ask ${botName}`} description={live ? "Only you see the answer unless you post it" : "Answers come from this meeting"} icon={<Sparkles />} />
      <form onSubmit={submit} className="space-y-3 px-4 pb-4">
        {!q && (
          <div className="flex flex-wrap gap-1.5" aria-label="Question ideas">
            {ideas.map((t) => (
              <button key={t} type="button" onClick={() => setQ(t)} className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[12px] text-muted transition-colors hover:border-line-strong hover:text-fg">{t}</button>
            ))}
          </div>
        )}
        <div className="relative">
          <Textarea
            aria-label="Question"
            placeholder={live ? "Ask about the meeting so far, or type / for commands" : "Ask about this meeting, or type / for commands"}
            value={q}
            onChange={(e) => setQ(e.target.value)}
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
        {live && <SwitchRow label="Answer in the meeting" hint="Post the answer to the meeting too" checked={broadcast} onCheckedChange={setBroadcast} />}
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!q.trim()} icon={<Send />}>Ask</Button>
      </form>
    </Card>
  );
}

function Simulator({ id, botName }: { id: string; botName: string }) {
  const [say, setSay] = useState(`Hey ${botName}, what is the capital of France?`);
  const [chat, setChat] = useState("");
  const [busy, setBusy] = useState("");
  async function run(body: { say?: string; chat?: string }, kind: string) {
    setBusy(kind);
    try {
      await api.simulate(id, { ...body, sender: "Alex" });
      if (kind === "chat") setChat("");
    } catch (e) {
      toast.error("Simulation failed", e);
    } finally {
      setBusy("");
    }
  }
  return (
    <Card>
      <CardHeader title="Test room" description="Make a pretend participant, Alex, speak or chat. The voice is synthesised and played into the call." icon={<Wand2 />} />
      <div className="space-y-2 px-4 pb-4">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run({ say }, "say"); }}>
          <Input aria-label="Something Alex says" className="min-w-0 flex-1" value={say} onChange={(e) => setSay(e.target.value)} />
          <Button type="submit" size="md" variant="outline" loading={busy === "say"} icon={<Mic />}>Say</Button>
        </form>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (chat.trim()) void run({ chat }, "chat"); }}>
          <Input aria-label="Chat message from Alex" className="min-w-0 flex-1" placeholder={`@${botName} who invented Linux?`} value={chat} onChange={(e) => setChat(e.target.value)} />
          <Button type="submit" size="md" variant="outline" loading={busy === "chat"} icon={<MessageSquare />}>Chat</Button>
        </form>
      </div>
    </Card>
  );
}


const TAB_IDS = ["notes", "actions", "docs", "board", "transcript", "answers"] as const;
type TabId = (typeof TAB_IDS)[number];
const isTab = (v: string | null): v is TabId => !!v && (TAB_IDS as readonly string[]).includes(v);

/**
 * The meeting's page: notes, action items, docs, whiteboards, transcript and answers, live while the meeting
 * runs. `?tab=` opens a tab; `?t=<seconds>` opens the transcript at that moment (used by "Ask your meetings").
 */
export default function MeetingPage() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const { upsert } = useMeetings();
  const approvals = useToolApprovals();
  const [state, dispatch] = useReducer(liveMeetingReducer, initialLiveState);
  const [error, setError] = useState<unknown>(null);
  const [tabChoice, setTabChoice] = useState<TabId | null>(() => {
    const t = params.get("tab");
    return isTab(t) ? t : params.get("t") !== null ? "transcript" : null;
  });
  const [jump] = useState<number | null>(() => {
    const raw = params.get("t");
    const t = raw === null ? NaN : Number(raw);
    return Number.isFinite(t) ? t : null;
  });
  const [flash, setFlash] = useState<number | null>(null);
  const [follow, setFollow] = useState(jump === null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [activityMissing, setActivityMissing] = useState(false);
  const [artifactsMissing, setArtifactsMissing] = useState(false);
  const [recapBusy, setRecapBusy] = useState<"" | "copy" | "share">("");
  const [find, setFind] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  const loadArtifacts = useCallback(async () => {
    try {
      dispatch({ type: "artifacts", artifacts: await api.artifacts(id) });
      setArtifactsMissing(false);
    } catch (e) {
      if (isUnsupported(e)) setArtifactsMissing(true);
      dispatch({ type: "artifacts", artifacts: [] });
    }
  }, [id]);

  const load = useCallback(async () => {
    try {
      const [detail, activity] = await Promise.all([
        api.meeting(id),
        api.activity({ meeting_id: id, limit: 60 }).catch((e) => {
          if (isUnsupported(e)) setActivityMissing(true);
          return undefined;
        }),
        loadArtifacts(),
      ]);
      dispatch({ type: "load", detail, activity });
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [id, loadArtifacts]);
  useEffect(() => {
    void load();
  }, [load]);

  const connected = useEvents(id, (event) => {
    dispatch({ type: "event", event });
    if (event.type === "status") upsert(event.data);
    // the host muting Lumi is shown as a notice on the page, not as a problem
    if (event.type === "error" && (event.data as { kind?: string }).kind !== "muted_by_host") toast.error("Lumi hit a problem", event.data.message);
  });

  // Reload once when the stream reconnects, to catch up on anything missed.
  const wasConnected = useRef(false);
  useEffect(() => {
    if (connected && wasConnected.current === false && state.detail) void load();
    wasConnected.current = connected;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  useEffect(() => {
    if (!state.speaking) return;
    const t = window.setTimeout(() => dispatch({ type: "speaking_done" }), Math.max(1500, state.speaking.duration_s * 1000));
    return () => window.clearTimeout(t);
  }, [state.speaking]);

  const d = state.detail;
  const tab: TabId = tabChoice ?? (d?.live ? "transcript" : "notes");
  const setTab = (v: string) => {
    if (!isTab(v)) return;
    setTabChoice(v);
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.set("tab", v);
      n.delete("t");
      return n;
    }, { replace: true });
  };

  const segCount = d?.segments.length ?? 0;
  useEffect(() => {
    const el = scroller.current;
    if (follow && el && tab === "transcript") el.scrollTo?.({ top: el.scrollHeight, behavior: "smooth" });
  }, [segCount, follow, tab, state.thinking]);

  // Open the transcript at ?t= once it has loaded.
  const jumped = useRef(false);
  useEffect(() => {
    if (jump === null || jumped.current || !d?.segments.length) return;
    jumped.current = true;
    const target = [...d.segments].reverse().find((s) => s.offset_s <= jump + 0.5) ?? d.segments[0];
    setFlash(target.id);
    requestAnimationFrame(() => document.getElementById(`seg-${target.id}`)?.scrollIntoView?.({ block: "center" }));
    const t = window.setTimeout(() => setFlash(null), 2600);
    return () => window.clearTimeout(t);
  }, [jump, d]);

  const suggestions = useMemo(() => (d ? pendingSuggestions(d.interactions) : []), [d]);
  const answers = useMemo(() => (d ? d.interactions.filter((i) => i.status !== "suggested" && i.status !== "dismissed").slice().reverse() : []), [d]);
  const people = useMemo(() => (d ? participantsOf(d) : []), [d]);
  const findQ = find.trim();
  const shown = useMemo(() => {
    if (!d) return [];
    const q = findQ.toLowerCase();
    return q ? d.segments.filter((s) => s.text.toLowerCase().includes(q) || (s.translation ?? "").toLowerCase().includes(q)) : d.segments;
  }, [d, findQ]);
  // Expired cards stay a few seconds to say Lumi answered without the web (each card drops itself).
  const waiting = useMemo(() => stillPending(approvals.pending.filter((a) => a.meeting_id === id), Date.now() - 5000), [approvals.pending, id]);

  if (error)
    return (
      <Page>
        <ErrorState error={error} onRetry={load} title="Couldn't open this meeting" />
      </Page>
    );
  if (!d)
    return (
      <Page wide>
        <Skeleton className="mb-3 h-4 w-32" />
        <Skeleton className="mb-8 h-7 w-80" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Skeleton className="h-[60vh]" />
          <div className="space-y-4"><Skeleton className="h-40" /><Skeleton className="h-64" /></div>
        </div>
      </Page>
    );

  const m = d.meeting;
  const live = d.live;
  const inCall = m.status === "in_meeting";
  const mock = m.platform.startsWith("mock");
  const policy = m.response_policy;
  const items = d.action_items ?? [];
  const docs = (state.artifacts ?? []).filter((a) => a.kind === "doc");
  const boards = (state.artifacts ?? []).filter((a) => a.kind === "whiteboard");
  const guests = new Set(m.guests ?? []);
  const notesOnly = guests.size > 0 && (m.guest_mode ?? "notes_only") === "notes_only";

  async function copyRecap() {
    setRecapBusy("copy");
    try {
      let text: string;
      try {
        text = (await api.recap(m.id, false)).text;
      } catch (e) {
        if (!isUnsupported(e)) throw e;
        text = recapText(d!);
      }
      if (await copyText(text)) toast.success("Recap copied", "Paste it wherever you like.");
      else toast.error("Couldn't copy the recap");
    } catch (e) {
      toast.error("Couldn't write the recap", e);
    } finally {
      setRecapBusy("");
    }
  }

  async function shareRecap() {
    setRecapBusy("share");
    try {
      const r = await api.recap(m.id, true);
      if (r.posted) toast.success("Recap shared in the call", "Notes so far and the action items.");
      else toast.info(`${m.bot_name} kept the recap here`, notesOnly ? "Outside guests are in the call, so it doesn't post. Use Copy recap to share it yourself." : "This meeting's settings don't let it post in the call. Use Copy recap to share it yourself.");
    } catch (e) {
      toast.error(isUnsupported(e) ? "This server can't share recaps yet" : "Couldn't share the recap", e);
    } finally {
      setRecapBusy("");
    }
  }

  return (
    <Page wide>
      <Link to="/meetings" className="mb-3 inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-fg"><ChevronLeft className="size-3.5" />Meetings</Link>

      <header className="mb-6 flex flex-wrap items-start gap-4">
        <PlatformIcon platform={m.platform} className="mt-0.5 size-10" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="mr-1 truncate text-[22px] font-semibold tracking-[-0.02em]">{meetingTitle(m)}</h1>
            <StatusBadge status={m.status} />
            {inCall && <RecordingIndicator startedAt={m.started_at} />}
            <ModeBadge mode={m.mode} />
            {guests.size > 0 && <Badge tone="amber" title={[...guests].join(", ")}><UserRoundX />Outside guests</Badge>}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted [&_svg]:size-3.5">
            <span>{platformLabel(m.platform)}</span>
            {m.started_at && <span>{when(m.started_at)}</span>}
            {m.started_at && !live && m.ended_at && <span>{duration(m.started_at, m.ended_at)}</span>}
            {live && policy && <span>{POLICY_LABEL[policy]}</span>}
            {m.translate_to && <span className="inline-flex items-center gap-1"><Languages aria-hidden />Translating to {languageName(m.translate_to)}</span>}
            {!mock && m.url && <a href={m.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 hover:text-fg"><ExternalLink aria-hidden />Call link</a>}
            {live && (
              <Tooltip content={connected ? "New lines appear as people speak" : "Catching up with the meeting"}>
                <span className="inline-flex items-center gap-1.5" tabIndex={0}>
                  <Dot tone={connected ? "green" : "amber"} pulse={!connected} />{connected ? "Up to date" : "Reconnecting"}
                </span>
              </Tooltip>
            )}
          </div>
          {m.status === "waiting_admission" && <p className="mt-2 text-[12.5px] text-warn">Admit “{m.bot_name}” from the meeting lobby.</p>}
          {m.status === "failed" && m.status_detail && <p className="mt-2 text-[12.5px] text-bad">{m.status_detail}</p>}
          {m.status !== "in_meeting" && m.status !== "failed" && m.status !== "ended" && m.status_detail && m.status !== "waiting_admission" && <p className="mt-2 text-[12.5px] text-muted">{m.status_detail}</p>}
          {live && notesOnly && <p className="mt-2 text-[12.5px] text-muted">Outside guests are in this call, so {m.bot_name} only takes notes. Answers come here instead of into the call.</p>}
        </div>
        {live && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="danger-soft" icon={<LogOut />} disabled={m.status === "ending"} onClick={() => setLeaveOpen(true)}>Leave</Button>
          </div>
        )}
      </header>

      {!live && m.summary && (
        <RecapHero summary={m.summary} items={items} people={people.length} length={duration(m.started_at, m.ended_at)} onOpen={setTab} />
      )}

      <AnimatePresence>{state.speaking && <SpeakingBar text={state.speaking.text} botName={m.bot_name} />}</AnimatePresence>

      <Notices notices={state.notices ?? []} />

      {waiting.length > 0 && (
        <section aria-label="Waiting for your OK" className="mb-6 space-y-3">
          <AnimatePresence initial={false}>
            {waiting.map((a) => (
              <ToolApprovalCard key={a.id} approval={a} onDecide={(dec) => approvals.decide(a, dec)} onExpired={() => window.setTimeout(() => approvals.drop(a.id), 4000)} />
            ))}
          </AnimatePresence>
        </section>
      )}

      {suggestions.length > 0 && (
        <section aria-label="Suggestions waiting for approval" className="mb-6 space-y-3">
          <AnimatePresence initial={false}>
            {suggestions.map((it) => (
              <SuggestionCard key={it.id} it={it} meetingId={m.id} onDecided={(r) => dispatch({ type: "event", event: { type: "interaction", meeting_id: m.id, data: r } })} />
            ))}
          </AnimatePresence>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Tabs value={tab} onValueChange={setTab} className="min-w-0">
          <TabsList className="scroll-thin overflow-x-auto">
            <TabsTrigger value="notes"><NotebookPen />Notes</TabsTrigger>
            <TabsTrigger value="actions"><ListChecks />Action items <Count n={items.filter((i) => !i.done).length} /></TabsTrigger>
            {(live || docs.length > 0 || tab === "docs") && <TabsTrigger value="docs"><FileText />Docs <Count n={docs.length} /></TabsTrigger>}
            {(live || boards.length > 0 || tab === "board") && <TabsTrigger value="board"><StickyNote />Whiteboard <Count n={boards.length} /></TabsTrigger>}
            <TabsTrigger value="transcript"><ScrollText />Transcript <Count n={d.segments.length} /></TabsTrigger>
            <TabsTrigger value="answers"><MessageSquare />Answers <Count n={answers.length} /></TabsTrigger>
          </TabsList>

          <TabsContent value="notes" className="mt-3 outline-none">
            <NotesPanel
              meetingId={m.id}
              notes={d.notes}
              locked={!!d.notes_locked}
              live={live}
              botName={m.bot_name}
              summary={m.summary}
              showOverview={live}
              onChange={(notes, locked) => dispatch({ type: "notes", notes, locked })}
            />
          </TabsContent>

          <TabsContent value="actions" className="mt-3 outline-none">
            <ActionItemsPanel meetingId={m.id} items={items} live={live} botName={m.bot_name} onChange={(next) => dispatch({ type: "action_items", items: next })} />
          </TabsContent>

          <TabsContent value="docs" className="mt-3 outline-none">
            <ArtifactsPanel kind="doc" meetingId={m.id} artifacts={state.artifacts} botName={m.bot_name} unsupported={artifactsMissing}
              onUpsert={(a) => dispatch({ type: "artifact", artifact: a })} onRemove={(aid) => dispatch({ type: "artifact_removed", id: aid })} onReload={loadArtifacts} />
          </TabsContent>

          <TabsContent value="board" className="mt-3 outline-none">
            <ArtifactsPanel kind="whiteboard" meetingId={m.id} artifacts={state.artifacts} botName={m.bot_name} unsupported={artifactsMissing}
              onUpsert={(a) => dispatch({ type: "artifact", artifact: a })} onRemove={(aid) => dispatch({ type: "artifact_removed", id: aid })} onReload={loadArtifacts} />
          </TabsContent>

          <TabsContent value="transcript" className="mt-3 outline-none">
            <Card className="relative">
              {d.segments.length > 0 && (
                <div className="flex items-center gap-2 border-b border-line px-3 py-2">
                  <SearchIcon className="size-3.5 shrink-0 text-muted" aria-hidden />
                  <input
                    type="search"
                    aria-label="Find in the transcript"
                    placeholder="Find in the transcript"
                    value={find}
                    onChange={(e) => { setFind(e.target.value); if (e.target.value) setFollow(false); }}
                    className="min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-faint"
                  />
                  {findQ && <span className="shrink-0 text-[12px] tabular-nums text-muted" role="status">{shown.length} of {d.segments.length} lines</span>}
                </div>
              )}
              <div ref={scroller} className="scroll-thin max-h-[calc(100vh-300px)] min-h-[420px] overflow-y-auto p-2"
                onWheel={(e) => { if (e.deltaY < 0 && follow) setFollow(false); }}>
                {d.segments.length === 0 ? (
                  <EmptyState icon={<Mic />} title={live ? "Listening…" : "No transcript"}>
                    {live ? `Lines appear here as people speak. Say “Hey ${m.bot_name}” and a question to get an answer.` : "Nothing was captured in this meeting."}
                  </EmptyState>
                ) : (
                  shown.length === 0 ? (
                    <EmptyState icon={<SearchIcon />} title="Nothing matches">Try other words, or clear the search to see every line.</EmptyState>
                  ) : (
                    <ul className="space-y-0.5">
                      {shown.map((s) => <TranscriptLine key={s.id} s={s} botName={m.bot_name} flash={flash === s.id} q={findQ} />)}
                    </ul>
                  )
                )}
                <AnimatePresence>
                  {state.thinking && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="m-2 flex items-center gap-2.5 rounded-sm border border-line bg-surface-2 px-3 py-2 text-[12.5px]" role="status">
                      <Loader2 className="size-3.5 animate-spin text-violet" aria-hidden />
                      <span className="font-medium text-fg">{state.thinking.stage}</span>
                      <span className="truncate text-muted">“{state.thinking.question}”</span>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
              {live && !follow && (
                <Button size="sm" variant="outline" icon={<ArrowDown />} onClick={() => setFollow(true)} className="absolute bottom-3 left-1/2 -translate-x-1/2 shadow-elevated">Follow live</Button>
              )}
            </Card>
            {d.segments.length > 0 && <Link to={`/transcripts/${m.id}`} className="mt-2 inline-flex text-[12px] text-muted hover:text-fg">Open the full transcript, with filters by speaker</Link>}
          </TabsContent>

          <TabsContent value="answers" className="mt-3 space-y-3 outline-none">
            {answers.length > 0 && <CitationLegend className="px-1" />}
            {answers.length === 0 ? (
              <Card><EmptyState icon={<MessageSquare />} title="No answers yet">Questions asked by voice, in chat or from this page appear here with their sources.</EmptyState></Card>
            ) : (
              answers.map((it) => (
                <AnswerCard key={it.id} it={it} footer={it.status === "approved" && <div className="mt-3 flex items-center gap-1.5 text-[11.5px] text-ok"><Check className="size-3.5" />Approved and posted</div>} />
              ))
            )}
          </TabsContent>
        </Tabs>

        <aside className="space-y-4" aria-label="Meeting tools">
          <AskBox id={m.id} live={live} botName={m.bot_name} onStop={() => setLeaveOpen(true)} onAnswered={(it) => { if (it) dispatch({ type: "event", event: { type: "interaction", meeting_id: m.id, data: it } }); else void load(); setTab("answers"); }} />
          {live && mock && <Simulator id={m.id} botName={m.bot_name} />}

          <SharePanel
            meetingId={m.id}
            name={meetingTitle(m)}
            page={() => ({ detail: d, artifacts: state.artifacts ?? [] })}
            live={live && inCall}
            busy={recapBusy}
            onCopy={copyRecap}
            onShareInCall={shareRecap}
            targets={<ShareMenu meetingId={m.id} />}
          />

          <Card>
            <CardHeader title="People" icon={<Users />} actions={<span className="text-[12px] tabular-nums text-muted">{people.length}</span>} />
            {people.length === 0 ? (
              <p className="px-4 pb-4 text-[12.5px] text-muted">Nobody has spoken yet.</p>
            ) : (
              <ul className="space-y-1 px-4 pb-4">
                {people.map((p) => (
                  <li key={p.name} className="flex items-center gap-2.5">
                    <Avatar name={p.name} className="size-6 text-[10px]" />
                    <span className="truncate text-[13px]">{p.name}</span>
                    {guests.has(p.name) && <Badge tone="amber">Guest</Badge>}
                    <span className="ml-auto text-[11.5px] tabular-nums text-faint">{p.lines ? `${p.lines} line${p.lines === 1 ? "" : "s"}` : "silent"}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {live && (
            <Card className="p-4 text-[12.5px] text-muted">
              <div className="mb-2 text-[12px] font-medium text-fg">In the meeting, anyone can</div>
              <ul className="space-y-1.5">
                <li>Say “Hey {m.bot_name}, …” and ask a question</li>
                <li>Type <code className="rounded bg-surface-3 px-1 text-fg">@{m.bot_name} question</code> in chat</li>
                <li>Say “{m.bot_name}, draft a plan for …” or type <code className="rounded bg-surface-3 px-1 text-fg">/doc</code> or <code className="rounded bg-surface-3 px-1 text-fg">/board</code></li>
                <li>Say “{m.bot_name}, share a recap” or type <code className="rounded bg-surface-3 px-1 text-fg">/recap</code></li>
                <li>Use <code className="rounded bg-surface-3 px-1 text-fg">/summary</code> or <code className="rounded bg-surface-3 px-1 text-fg">/translate es …</code></li>
              </ul>
            </Card>
          )}

          {!activityMissing && (live || state.activity.length > 0) && (
            <Card>
              <CardHeader
                title={`What ${m.bot_name} did`}
                icon={<Sparkles />}
                actions={<Link to={`/activity?meeting=${m.id}`} className="text-[12px] text-muted hover:text-fg">See all</Link>}
              />
              {state.activity.length === 0 ? (
                <EmptyState compact icon={<Sparkles />} title="Nothing yet">
                  {`Each step shows here as ${m.bot_name} listens, looks things up and answers.`}
                </EmptyState>
              ) : (
                <ul className="scroll-thin max-h-[320px] overflow-y-auto border-t border-line px-3 py-1.5">
                  <AnimatePresence initial={false}>
                    {state.activity.slice(0, 40).map((a) => (
                      <motion.li key={a.id} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} transition={{ duration: 0.2 }}>
                        <ActivityRailItem a={a} />
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              )}
            </Card>
          )}

          {!live && m.summary && (
            <Link to={`/summaries/${m.id}`} className="flex items-center gap-3 rounded-md border border-line bg-surface-1 p-4 transition-colors hover:border-line-strong">
              <FileText className="size-4 text-muted" />
              <div className="min-w-0"><div className="text-[13px] font-medium">Full minutes</div><div className="truncate text-[12px] text-muted">A printable page with every point</div></div>
              <Badge tone="violet" className="ml-auto">Open</Badge>
            </Link>
          )}
        </aside>
      </div>

      <ConfirmDialog
        open={leaveOpen}
        onOpenChange={setLeaveOpen}
        danger
        title={`Remove ${m.bot_name} from the meeting?`}
        description="Lumi leaves the call and writes the minutes. The transcript so far is kept."
        confirmLabel="Leave meeting"
        onConfirm={async () => {
          try {
            await api.stop(m.id);
            toast.info("Leaving the meeting", "The summary will appear in a moment.");
          } catch (e) {
            toast.error("Couldn't leave the meeting", e);
            throw e;
          }
        }}
      />
    </Page>
  );
}
