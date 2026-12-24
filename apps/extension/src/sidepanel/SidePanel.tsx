import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, CircleCheck, FileText, Info, Mic, Monitor, RotateCcw, Settings as SettingsIcon, Sparkles, Square, TriangleAlert } from "lucide-react";
import { Banner, Button, Dot, ICON, ICON_SM, IconButton, LevelMeter, Logo, Segmented, Spinner, cx } from "../ui/components";
import { formatElapsed, useFeed, useLumi, useMeetTabs, usePrompts, useSession, useSettings, useTargetTab, useTheme, useTick, type LumiStatus } from "../ui/hooks";
import { LumiStatusLine } from "../ui/LumiStatus";
import { JoinPrompt } from "../ui/JoinPrompt";
import { isPromptLive } from "../shared/companion";
import { SessionControls, connLabel, openSettings } from "../ui/SessionControls";
import { PendingCard, TimelineItems, type Filter } from "./Timeline";
import { liveApprovals, liveNotices, livePending, type Feed } from "../shared/feed";
import { techWordsIn } from "../shared/words";
import { CHAT_COMMANDS } from "../shared/approvals";
import { ApprovalCard } from "./ApprovalCard";
import { sendToWorker, type Reply } from "../shared/messages";
import { isActive, type SessionState } from "../shared/state";
import type { Activity, Summary } from "../shared/types";
import type { Settings } from "../shared/settings";

function ActivityStrip({ activity }: { activity: Activity[] }) {
  // what Lumi is doing, in its own words; anything technical is left out
  const items = activity.filter((a) => !techWordsIn(`${a.action} ${a.detail ?? ""}`).length).slice(0, 6);
  if (!items.length) return null;
  return (
    <div className="flex items-center gap-3 overflow-x-auto border-b border-line px-4 py-1.5 [scrollbar-width:none] [mask-image:linear-gradient(to_right,black_85%,transparent)]" aria-label="Agent activity">
      {items.map((a, i) => (
        <span
          key={`${a.id}-${i}`}
          className={cx("flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px]", i === 0 ? "text-muted" : "text-faint")}
          title={a.detail || a.action}
        >
          <Dot tone={a.status === "error" ? "bad" : a.status === "skipped" ? "idle" : i === 0 ? "violet" : "idle"} />
          <span className="font-mono text-[10.5px] uppercase tracking-[0.04em]">{a.agent}</span>
          <span className="max-w-[160px] truncate">{a.action}</span>
          {typeof a.duration_ms === "number" && a.duration_ms > 0 && (
            <span className="font-mono text-[10.5px] text-faint">{a.duration_ms >= 1000 ? `${(a.duration_ms / 1000).toFixed(1)}s` : `${a.duration_ms}ms`}</span>
          )}
        </span>
      ))}
    </div>
  );
}

function List({ title, items }: { title: string; items?: string[] }) {
  if (!items?.length) return null;
  return (
    <div className="mt-3">
      <div className="mb-1 text-[11px] font-medium uppercase tracking-[0.06em] text-faint">{title}</div>
      <ul className="space-y-1">
        {items.map((t, i) => (
          <li key={i} className="flex gap-2 text-[12.5px] leading-[1.5] text-fg/90">
            <span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-faint" />
            <span>{t}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SummaryCard({ summary, link }: { summary: Summary; link: string }) {
  return (
    <section className="mm-fade-in my-4 rounded-lg border border-line bg-surface-1 mm-shadow" aria-label="Meeting summary" data-meeting-content>
      <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
        <div className="flex items-center gap-2 text-[13px] font-semibold">
          <FileText {...ICON} className="text-violet" />
          {summary.title || "Meeting summary"}
        </div>
        {link && (
          <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg">
            Meeting page <ArrowUpRight size={12} strokeWidth={1.75} />
          </a>
        )}
      </div>
      <div className="px-3.5 py-3">
        {summary.overview && <p className="text-[13px] leading-[1.6] text-fg">{summary.overview}</p>}
        <List title="Key points" items={summary.key_points} />
        <List title="Decisions" items={summary.decisions} />
        {!!summary.action_items?.length && (
          <div className="mt-3">
            <div className="mb-1 text-[11px] font-medium uppercase tracking-[0.06em] text-faint">Action items</div>
            <ul className="space-y-1">
              {summary.action_items.map((a, i) => (
                <li key={i} className="flex items-start gap-2 text-[12.5px] leading-[1.5]">
                  <CircleCheck size={13} strokeWidth={1.75} className="mt-[3px] shrink-0 text-faint" />
                  <span className="text-fg/90">
                    {a.task}
                    {(a.owner || a.due) && (
                      <span className="text-muted">
                        {" "}
                        · {a.owner}
                        {a.owner && a.due ? ", " : ""}
                        {a.due}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <List title="Open questions" items={summary.open_questions} />
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            className="mt-3.5 flex h-8 w-full items-center justify-center gap-1.5 rounded-sm border border-line bg-surface-2 text-[12.5px] font-medium text-fg transition-colors mm-ease hover:border-line-strong hover:bg-surface-3"
          >
            Open the meeting page <ArrowUpRight {...ICON_SM} />
          </a>
        )}
        {!link && <p className="mt-3.5 text-[11.5px] text-faint">The notes, transcript and this summary are also in the Lumi app.</p>}
      </div>
    </section>
  );
}

function AskBox({ session, botName }: { session: SessionState; botName: string }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const live = session.status === "live";
  const ref = useRef<HTMLTextAreaElement>(null);

  async function submit() {
    const question = q.trim();
    if (!question || !live) return;
    setBusy(true);
    setErr("");
    const reply = await sendToWorker({ target: "sw", kind: "session/ask", question }).catch((e: Error) => ({ ok: false, error: e.message }));
    setBusy(false);
    if (reply?.ok) setQ("");
    else setErr(reply?.error ?? "Could not send");
  }

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(120, el.scrollHeight)}px`;
  }, [q]);

  return (
    <div className="border-t border-line bg-bg px-3 pb-3 pt-2.5">
      {err && <div className="mb-1.5 text-[11.5px] text-bad">{err}</div>}
      <div
        className={cx(
          "flex items-end gap-2 rounded-md border bg-surface-1 py-1.5 pl-3 pr-1.5 transition-colors mm-ease",
          live ? "border-line-strong focus-within:border-violet/60" : "border-line opacity-70",
        )}
      >
        <Sparkles size={14} strokeWidth={1.75} className="mb-[7px] shrink-0 text-violet" />
        <textarea
          ref={ref}
          rows={1}
          value={q}
          disabled={!live}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder={live ? `Ask ${botName} anything` : `Start a session to ask ${botName}`}
          aria-label={`Ask ${botName}`}
          className="max-h-[120px] min-h-[22px] flex-1 resize-none bg-transparent py-[3px] text-[13px] leading-[1.45] text-fg outline-none placeholder:text-faint"
        />
        <button
          onClick={() => void submit()}
          disabled={!live || !q.trim() || busy}
          aria-label="Send question"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm bg-violet-strong text-white transition-opacity mm-ease disabled:opacity-30"
        >
          {busy ? <Spinner size={12} /> : <ArrowUp size={14} strokeWidth={2.25} />}
        </button>
      </div>
      <div className="mt-1.5 px-0.5 text-[10.5px] text-faint">Only you see this panel. Answers are posted to the meeting only by your policy or approval.</div>
      <div className="mt-1 px-0.5 text-[10.5px] text-faint" aria-label="Chat commands">
        In the Meet chat:{" "}
        {CHAT_COMMANDS.map((c, i) => (
          <span key={c.command} title={c.detail}>
            {i > 0 && " · "}
            <code className="font-mono text-muted">{c.command}</code>
          </span>
        ))}
      </div>
    </div>
  );
}

function EmptyLive({ botName }: { botName: string }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-md border border-line bg-surface-1">
        <span className="h-2 w-2 rounded-full bg-bad mm-rec-dot" />
      </div>
      <div className="text-[13px] font-medium text-fg">Listening</div>
      <p className="mt-1 max-w-[260px] text-[12px] leading-[1.5] text-muted">
        The transcript appears here as people speak. Questions asked in the call or the chat are researched by {botName}.
      </p>
    </div>
  );
}

function Timeline({ feed, filter, botName, session, settings }: { feed: Feed; filter: Filter; botName: string; session: SessionState; settings: Settings }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [stick, setStick] = useState(true);
  const now = useTick(5000);
  const pending = livePending(feed, now);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick) el.scrollTop = el.scrollHeight;
  }, [feed, stick, filter]);

  const empty = feed.order.length === 0 && pending.length === 0 && !feed.summary;
  const link = session.dashboardLink;
  void settings;

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
        }}
        className="h-full overflow-y-auto px-4 pb-4"
      >
        {empty && isActive(session) && <EmptyLive botName={botName} />}
        <TimelineItems feed={feed} filter={filter} botName={botName} />
        {filter !== "transcript" && pending.map((p) => <PendingCard key={p.question} p={p} botName={botName} />)}
        {session.status === "stopping" && !feed.summary && (
          <div className="my-4 flex items-center gap-2 text-[12px] text-muted">
            <Spinner size={12} /> Writing the summary...
          </div>
        )}
        {feed.summary && <SummaryCard summary={feed.summary} link={link} />}
      </div>
      {!stick && (
        <button
          onClick={() => setStick(true)}
          className="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full border border-line-strong bg-surface-2 px-2.5 py-1 text-[11.5px] text-fg mm-shadow"
        >
          <ArrowDown size={12} strokeWidth={2} /> Latest
        </button>
      )}
    </div>
  );
}

/** "Describe the screen": a picture of the meeting tab goes to Lumi, which says what is shown. */
function ScreenButton({ live, lastScreenAt }: { live: boolean; lastScreenAt: number }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [askedAt, setAskedAt] = useState(0);
  const now = useTick(1000, askedAt > 0);
  // the description arrives a moment later; stop waiting when it is in, or after a while
  const waiting = askedAt > 0 && lastScreenAt < askedAt && now - askedAt < 45_000;
  async function describe() {
    setBusy(true);
    setErr("");
    const started = Date.now();
    const r: Reply = await sendToWorker({ target: "sw", kind: "session/screen" }).catch(() => ({ ok: false, error: "Lumi couldn't describe the screen just now." }));
    setBusy(false);
    if (!r?.ok) setErr(r?.error ?? "Lumi couldn't describe the screen just now.");
    else setAskedAt(r.waiting ? started : 0);
  }
  const looking = busy || waiting;
  return (
    <div>
      <Button size="sm" onClick={() => void describe()} disabled={!live || looking} aria-label="Describe the screen">
        {looking ? <Spinner size={11} /> : <Monitor {...ICON_SM} size={13} />}
        {looking ? "Looking at the screen\u2026" : "Describe the screen"}
      </Button>
      {err && <div className="mt-1.5 text-[11.5px] leading-[1.45] text-warn">{err}</div>}
    </div>
  );
}

function ScreenCard({ screen, now }: { screen: NonNullable<Feed["screen"]>; now: number }) {
  if (now - screen.at > 10 * 60_000) return null;
  return (
    <section aria-label="On the screen" className="mm-fade-in rounded-md border border-blue/30 bg-surface-1 px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.06em] text-blue">
        <Monitor size={12} strokeWidth={1.75} /> On the screen
      </div>
      <p className="mt-1 text-[12.5px] leading-[1.5] text-fg/90" data-meeting-content>{screen.text}</p>
    </section>
  );
}

function Notices({ feed, now }: { feed: Feed; now: number }) {
  const list = liveNotices(feed, now);
  if (!list.length) return null;
  return (
    <ul aria-label="Call updates" className="space-y-1">
      {list.map((n) => (
        <li key={`${n.kind}-${n.at}`} className={cx("flex items-start gap-1.5 text-[11.5px] leading-[1.45]", n.tone === "warn" ? "text-warn" : "text-muted")}>
          {n.tone === "warn" ? <TriangleAlert size={12} strokeWidth={1.75} className="mt-[2px] shrink-0" /> : <Info size={12} strokeWidth={1.75} className="mt-[2px] shrink-0" />}
          <span>{n.text}</span>
        </li>
      ))}
    </ul>
  );
}

function LiveBar({ session, settings }: { session: SessionState; settings: Settings }) {
  const [busy, setBusy] = useState(false);
  const stopping = session.status === "stopping";
  async function stop() {
    setBusy(true);
    try {
      await sendToWorker({ target: "sw", kind: "session/stop" });
    } finally {
      setBusy(false);
    }
  }
  const team = !!settings.backendUrl;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 rounded-md border border-line bg-surface-1 py-1.5 pl-3 pr-1.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {session.status === "live" ? <LevelMeter level={session.level} /> : <Spinner size={12} />}
          <span className="truncate text-[12px] text-muted">
            {stopping ? "Finishing the summary" : session.status === "starting" ? "Starting" : session.includeMic && !session.micError ? "Meeting audio and your microphone" : "Meeting audio of this tab"}
          </span>
          {session.includeMic && !session.micError && session.status === "live" && <Mic size={12} strokeWidth={1.75} className="shrink-0 text-muted" />}
        </div>
        <Button variant="danger" size="sm" onClick={stop} disabled={busy || stopping} aria-label="Stop transcription">
          {stopping ? <Spinner size={11} /> : <Square size={10} strokeWidth={2.25} fill="currentColor" />}
          Stop
        </Button>
      </div>
      {session.micError && (
        <Banner tone="warn" title="Microphone not included">
          {session.micError}{" "}
          <button className="text-violet underline-offset-2 hover:underline" onClick={() => void chrome.tabs.create({ url: chrome.runtime.getURL("permission.html") })}>
            Grant access
          </button>
        </Banner>
      )}
      {session.backendDown && (
        <Banner tone="bad" title={team ? "Your team's Lumi isn't answering" : "Open Lumi on this computer"}>
          Lumi keeps the last few seconds of audio and keeps trying.
        </Banner>
      )}
    </div>
  );
}

export function SidePanel() {
  const [settings, , loaded] = useSettings();
  useTheme(settings.theme);
  const lumi: LumiStatus = useLumi(settings, loaded);
  const session = useSession();
  const feed = useFeed();
  const tab = useTargetTab();
  const meetTabs = useMeetTabs();
  const [filter, setFilter] = useState<Filter>("all");
  const now = useTick(1000, isActive(session));
  const meet = tab?.id !== undefined ? meetTabs[String(tab.id)] : undefined;
  const active = isActive(session);
  const prompts = usePrompts();
  const prompt = tab?.id !== undefined ? prompts[String(tab.id)] : undefined;
  const hasFeed = feed.order.length > 0 || !!feed.summary || feed.pending.length > 0;
  const showTimeline = active || (session.status !== "idle" && hasFeed);
  const botName = session.botName || settings.botName;
  const title = session.title || feed.meeting?.title || (active ? session.meetingCode : "") || "Lumi";
  const recentError = feed.errors.length ? feed.errors[feed.errors.length - 1] : null;
  const c = connLabel(session);
  const approvals = liveApprovals(feed, now);
  const pageLink = session.dashboardLink;

  useEffect(() => {
    document.title = active ? `Lumi · ${title}` : "Lumi";
  }, [active, title]);

  if (!loaded) return null;

  return (
    <div className="flex h-screen flex-col bg-bg text-fg">
      <header className="border-b border-line px-4 pb-2.5 pt-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <Logo size={22} />
            <div className="min-w-0">
              <div className="truncate text-[13.5px] font-semibold tracking-[-0.01em]" data-meeting-content>{title}</div>
              <div className="flex items-center gap-1.5 text-[11.5px] text-muted">
                {active ? (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-[4px] bg-bad/12 px-1 py-[1px] font-mono text-[10px] font-semibold tracking-[0.06em] text-bad">
                      <span className={cx("h-1.5 w-1.5 rounded-full bg-bad", session.status === "live" && "mm-rec-dot")} />
                      REC
                    </span>
                    <span className="font-mono tabular-nums">{session.startedAt ? formatElapsed(now - session.startedAt) : "0:00"}</span>
                    <span className="text-faint">·</span>
                    <Dot tone={c.tone} />
                    <span className="truncate">{c.text}</span>
                  </>
                ) : session.status === "ended" ? (
                  <span>Session ended</span>
                ) : (
                  <span>Your meeting companion</span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-0.5">
            {!active && session.status !== "idle" && (
              <IconButton label="New session" onClick={() => void sendToWorker({ target: "sw", kind: "session/reset" })}>
                <RotateCcw {...ICON} />
              </IconButton>
            )}
            <IconButton label="Settings" onClick={openSettings}>
              <SettingsIcon {...ICON} />
            </IconButton>
          </div>
        </div>
      </header>

      {showTimeline && <ActivityStrip activity={feed.activity} />}

      <div className={cx("space-y-2.5 px-4", showTimeline ? "pt-3" : "pt-4")}>
        {!active && (
          <div className="rounded-md border border-line bg-surface-1 px-3 py-2.5">
            <LumiStatusLine lumi={lumi} />
          </div>
        )}
        {active ? (
          <LiveBar session={session} settings={settings} />
        ) : isPromptLive(prompt) ? (
          <JoinPrompt prompt={prompt} />
        ) : (
          !showTimeline && <SessionControls tab={tab} meet={meet} session={session} settings={settings} lumi={lumi} />
        )}
        {session.status === "error" && showTimeline && session.error && (
          <Banner tone="bad" title={session.error.kind === "auth" ? "Lumi didn't let this browser in" : "Session stopped"}
            action={session.error.kind === "auth" && settings.backendUrl ? <Button size="sm" onClick={openSettings}>Settings</Button> : undefined}>
            {session.error.message}
          </Banner>
        )}
        {active && approvals.length > 0 && <ApprovalCard approval={approvals[0]} now={now} more={approvals.length - 1} />}
        {showTimeline && <Notices feed={feed} now={now} />}
        {active && <ScreenButton live={session.status === "live"} lastScreenAt={feed.screen?.at ?? 0} />}
        {showTimeline && feed.screen && <ScreenCard screen={feed.screen} now={now} />}
        {recentError && Date.now() - recentError.at < 120_000 && (
          <div className="text-[11.5px] leading-[1.45] text-warn">{recentError.message}</div>
        )}
      </div>

      {showTimeline ? (
        <>
          <div className="flex items-center gap-2 px-4 pb-1 pt-3">
            <Segmented
              size="sm"
              label="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All" },
                { value: "transcript", label: "Transcript" },
                { value: "assistant", label: "Assistant" },
              ]}
            />
            {pageLink && (
              <a
                href={pageLink}
                target="_blank"
                rel="noreferrer"
                className="ml-auto inline-flex shrink-0 items-center gap-1 text-[12px] text-muted hover:text-fg"
              >
                Open meeting page <ArrowUpRight size={12} strokeWidth={1.75} />
              </a>
            )}
          </div>
          <Timeline feed={feed} filter={filter} botName={botName} session={session} settings={settings} />
          <AskBox session={session} botName={botName} />
        </>
      ) : (
        <div className="flex-1 overflow-y-auto px-4 pb-6 pt-5">
          <div className="space-y-3 text-[12px] leading-[1.55] text-muted">
            <p className="text-[12.5px] text-fg/90">What you get while a session runs:</p>
            <ul className="space-y-2">
              {[
                ["Live transcript", "of the meeting audio in this tab, with translations when enabled."],
                [`${botName} answers`, "questions from the call and the chat, with numbered sources."],
                ["You stay in control", "suggestions are posted only when you approve them, unless you pick Auto."],
                ["A summary", "with decisions and action items when you stop."],
              ].map(([t, d]) => (
                <li key={t} className="flex gap-2.5">
                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-violet" />
                  <span>
                    <span className="text-fg">{t}</span> {d}
                  </span>
                </li>
              ))}
            </ul>
            <p className="pt-2 text-[11.5px] text-faint">
              Lumi runs inside your own Meet tab. It is not a meeting participant, and other people do not see it unless it posts in the chat for you.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
