import { Bug, Check, Copy, Download, ExternalLink, HeartPulse, LifeBuoy, PlayCircle, RotateCw, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Page, PageHeader, SectionLabel } from "../components/PageHeader";
import { CrashReportDialog } from "../components/support/CrashReportDialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Segmented } from "../components/ui/segmented";
import { toast } from "../components/ui/toast";
import { useApi } from "../hooks/useApi";
import { useCompanion } from "../hooks/useCompanion";
import { api } from "../lib/api";
import { SLASH_COMMANDS, usageLine } from "../lib/slashCommands";
import { crashChanged, CRASH_CHANGED_EVENT, HELP_URL, support, type CrashPreference } from "../lib/support";
import { copyText } from "../lib/utils";

function Fix({ icon, problem, children, action }: { icon: ReactNode; problem: string; children: ReactNode; action: ReactNode }) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-sm border border-line bg-surface-2 text-muted [&_svg]:size-4">{icon}</span>
        <div className="min-w-0">
          <h3 className="text-[13.5px] font-medium">{problem}</h3>
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{children}</p>
        </div>
      </div>
      <div className="mt-auto">{action}</div>
    </Card>
  );
}

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : WHEN.format(d);
};

const PREF_HINT: Record<CrashPreference, string> = {
  not_asked: "Lumi asks you the first time it crashes.",
  on: "After a crash, Lumi shows you the report. Nothing is sent unless you post it yourself.",
  off: "Lumi keeps no crash reports.",
};

export default function HelpPage() {
  const nav = useNavigate();
  const { setup } = useCompanion();
  const about = useApi(() => support.about(), []);
  const crashes = useApi(() => support.crashReports(), []);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const reloadCrashes = crashes.reload;
  useEffect(() => {
    const on = () => void reloadCrashes();
    window.addEventListener(CRASH_CHANGED_EVENT, on);
    return () => window.removeEventListener(CRASH_CHANGED_EVENT, on);
  }, [reloadCrashes]);

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    try {
      await fn();
      if (done) toast.success(done);
    } catch (e) {
      toast.error("That didn't work", e);
    } finally {
      setBusy(null);
    }
  }

  const setupReady = setup.data ? setup.data.ready : true;
  const supportMissing = about.unsupported || crashes.unsupported;

  return (
    <Page>
      <PageHeader
        title="Help"
        description="Quick fixes for common problems, your crash reports, and how to tell the developer about a problem."
        actions={<a href={HELP_URL} target="_blank" rel="noreferrer noopener"><Button variant="outline" icon={<ExternalLink />}>Help page</Button></a>}
      />

      <SectionLabel>Quick fixes</SectionLabel>
      <div className="mb-8 grid gap-4 md:grid-cols-2">
        {about.data?.desktop && (
          <Fix icon={<RotateCw />} problem="Lumi seems stuck or stopped answering" action={
            <Button variant="outline" icon={<RotateCw />} loading={busy === "restart"} onClick={() => void run("restart", support.restartEngine, "Restarting Lumi. This takes a few seconds.")}>Restart Lumi</Button>
          }>
            Restarting Lumi's engine fixes most of these. A meeting in progress stops, and its notes so far are kept.
          </Fix>
        )}
        <Fix icon={<Download />} problem="Lumi can't hear, answer or speak" action={
          setupReady
            ? <Link to="/health"><Button variant="outline" icon={<HeartPulse />}>Check every part</Button></Link>
            : <Button variant="outline" icon={<Download />} loading={busy === "setup"} onClick={() => void run("setup", () => api.setupInstall({}), "Download started")}>Finish the download</Button>
        }>
          {setupReady
            ? "System health checks each part Lumi needs and says how to fix the ones that aren't working."
            : "Some of what Lumi needs hasn't finished downloading yet. This picks up where it stopped."}
        </Fix>
        <Fix icon={<PlayCircle />} problem="Not sure Lumi can join your calls?" action={
          <Button variant="outline" icon={<PlayCircle />} loading={busy === "test"} onClick={() => void run("test", async () => {
            const m = await api.startTest("meet");
            nav(`/meetings/${encodeURIComponent(m.id)}`);
          })}>Try a practice meeting</Button>
        }>
          Lumi joins a pretend meeting on this computer, so you can watch it listen, take notes and answer.
        </Fix>
        <Fix icon={<LifeBuoy />} problem="Something else" action={
          <a href={HELP_URL} target="_blank" rel="noreferrer noopener"><Button variant="outline" icon={<ExternalLink />}>Open the help page</Button></a>
        }>
          The help page covers installing, the first start, joining calls, sound and the Chrome extension.
        </Fix>
      </div>

      <SectionLabel>Commands</SectionLabel>
      <Card className="mb-8 p-4">
        <p className="mb-3 text-[13px] leading-relaxed text-muted">
          Type these in the meeting chat during a call, or in the Ask box in Lumi, where a list opens as soon as you type /.
          Anyone in the call can type /stop. When a guest asks for notes, a web search, a doc or a whiteboard, Lumi waits for your OK.
          Only you get the follow-up email from /recap, and Lumi never sends it.
        </p>
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]" aria-label="Commands">
          {SLASH_COMMANDS.map((c) => (
            <div key={c.name} className="contents">
              <dt className="font-mono text-[12.5px] text-fg">{usageLine(c)}</dt>
              <dd className="text-[12.5px] text-muted">{c.description}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {!supportMissing && (
        <>
          <SectionLabel
            actions={crashes.data && crashes.data.reports.length > 0 && (
              <Button variant="ghost" size="sm" icon={<Trash2 />} onClick={() => void run("clear", async () => { await support.deleteAllCrashReports(); crashChanged(); }, "Crash reports deleted")}>Delete all</Button>
            )}
          >Crash reports</SectionLabel>
          <Card className="mb-8 p-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium">After a crash</div>
                <p className="text-[12px] text-muted">{crashes.data ? PREF_HINT[crashes.data.preference] : " "}</p>
              </div>
              {crashes.data && (
                <Segmented<CrashPreference>
                  aria-label="Crash reports"
                  value={crashes.data.preference === "not_asked" ? "not_asked" : crashes.data.preference}
                  onChange={(v) => void run("pref", async () => { await support.setPreference(v); crashChanged(); })}
                  options={[
                    ...(crashes.data.preference === "not_asked" ? [{ value: "not_asked" as const, label: "Ask me" }] : []),
                    { value: "on", label: "Show me reports" },
                    { value: "off", label: "Keep none" },
                  ]}
                />
              )}
            </div>
            {crashes.data && crashes.data.reports.length > 0 ? (
              <ul className="mt-4 divide-y divide-line border-t border-line">
                {crashes.data.reports.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                    <Bug className="size-4 text-muted" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px]">{r.summary}</div>
                      <div className="text-[11.5px] text-muted">{when(r.created_at)}{r.count > 1 ? ` · ${r.count} times` : ""}</div>
                    </div>
                    {r.state === "sent" && <Badge tone="green"><Check />Posted</Badge>}
                    <Button variant="outline" size="sm" onClick={() => setOpen(r.id)}>Look at it</Button>
                  </li>
                ))}
              </ul>
            ) : (
              crashes.data && crashes.data.preference !== "off" && <p className="mt-3 text-[12.5px] text-muted">No crashes saved. Good news.</p>
            )}
          </Card>

          <SectionLabel>Tell the developer about a problem</SectionLabel>
          <Card className="p-4">
            <p className="text-[12.5px] leading-relaxed text-muted">
              Opens a new issue on GitHub where you describe what happened. These details about your computer are filled in, so you don't have to look them up. You see everything before you press Submit.
            </p>
            {about.data && <pre className="mt-3 whitespace-pre-wrap rounded-sm border border-line bg-surface-2 px-3 py-2 font-mono text-[11.5px] text-fg">{about.data.text}</pre>}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="primary" icon={<ExternalLink />} disabled={!about.data} onClick={() => about.data && window.open(about.data.issue_url, "_blank", "noopener,noreferrer")}>Report a problem on GitHub</Button>
              <Button variant="outline" icon={copied ? <Check /> : <Copy />} disabled={!about.data} onClick={async () => {
                if (about.data && (await copyText(about.data.text))) {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }
              }}>{copied ? "Copied" : "Copy details"}</Button>
            </div>
            <p className="mt-2 text-[11.5px] text-faint">GitHub issues are public and need a free GitHub account. Never paste meeting notes, names or links into an issue.</p>
          </Card>
        </>
      )}
      <CrashReportDialog id={open} open={open !== null} onOpenChange={(o) => !o && setOpen(null)} />
    </Page>
  );
}
