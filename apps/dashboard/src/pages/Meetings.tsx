import { Download, ExternalLink, FileText, MoreHorizontal, Plus, ScrollText, Search, SearchX, Trash2, Video } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EXPORTS, downloadExport } from "../components/ExportMenu";
import { JoinMeetingForm } from "../components/JoinMeeting";
import { Avatar, ModeBadge, PlatformIcon, StatusBadge } from "../components/meeting-bits";
import { Page, PageHeader } from "../components/PageHeader";
import { ErrorState } from "../components/ErrorState";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Dialog, DialogContent } from "../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  MenuHint,
} from "../components/ui/dropdown-menu";
import { EmptyState } from "../components/ui/empty-state";
import { Input } from "../components/ui/input";
import { Segmented } from "../components/ui/segmented";
import { Select } from "../components/ui/select";
import { SkeletonRows } from "../components/ui/skeleton";
import { toast } from "../components/ui/toast";
import { useMeetings } from "../hooks/useMeetings";
import { api } from "../lib/api";
import { duration, isActive, meetingTitle, platformLabel, when } from "../lib/format";
import type { Meeting } from "../lib/types";

type StatusFilter = "all" | "live" | "ended" | "failed";
type ModeFilter = "all" | "bot" | "extension" | "local";

function matches(m: Meeting, q: string, platform: string, status: StatusFilter, mode: ModeFilter) {
  if (q) {
    const hay = `${meetingTitle(m)} ${m.title} ${m.url} ${(m.participants ?? []).join(" ")} ${m.summary?.overview ?? ""}`.toLowerCase();
    if (!q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  if (platform === "test" ? !m.platform.startsWith("mock") : platform && m.platform !== platform) return false;
  if (status === "live" && !isActive(m.status)) return false;
  if (status === "ended" && m.status !== "ended") return false;
  if (status === "failed" && m.status !== "failed") return false;
  if (mode !== "all" && (m.mode ?? "bot") !== mode) return false;
  return true;
}

function Participants({ names }: { names: string[] }) {
  if (!names.length) return <span className="text-faint">—</span>;
  return (
    <span className="flex items-center" title={names.join(", ")}>
      {names.slice(0, 4).map((n, i) => (
        <Avatar key={n} name={n} className={i ? "-ml-1.5 size-6 text-[9.5px] ring-2 ring-[var(--mm-surface-1)]" : "size-6 text-[9.5px] ring-2 ring-[var(--mm-surface-1)]"} />
      ))}
      {names.length > 4 && <span className="ml-1.5 text-[11.5px] text-muted">+{names.length - 4}</span>}
    </span>
  );
}

function RowMenu({ m, onDelete }: { m: Meeting; onDelete: () => void }) {
  const nav = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${meetingTitle(m)}`} onClick={(e) => e.stopPropagation()}><MoreHorizontal /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem onSelect={() => nav(`/meetings/${m.id}`)}><Video />Open meeting</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => nav(`/transcripts/${m.id}`)}><ScrollText />Transcript</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => nav(`/summaries/${m.id}`)}><FileText />Summary</DropdownMenuItem>
        {!m.platform.startsWith("mock") && m.url && (
          <DropdownMenuItem onSelect={() => window.open(m.url, "_blank", "noopener,noreferrer")}><ExternalLink />Open call link</DropdownMenuItem>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger><Download />Export</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {EXPORTS.map((x) => (
              <DropdownMenuItem key={x.format} onSelect={() => void downloadExport(m.id, x.format, meetingTitle(m))}>{x.icon}{x.label}<MenuHint>{x.ext}</MenuHint></DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem danger disabled={isActive(m.status)} onSelect={onDelete}><Trash2 />Delete{isActive(m.status) && <MenuHint>live</MenuHint>}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function MeetingsPage() {
  const { meetings, error, reload, remove } = useMeetings();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [platform, setPlatform] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [mode, setMode] = useState<ModeFilter>("all");
  const [joinOpen, setJoinOpen] = useState(false);
  const [toDelete, setToDelete] = useState<Meeting | null>(null);

  const list = useMemo(() => (meetings ?? []).filter((m) => matches(m, q, platform, status, mode)), [meetings, q, platform, status, mode]);
  const filtered = q || platform || status !== "all" || mode !== "all";
  const clear = () => { setQ(""); setPlatform(""); setStatus("all"); setMode("all"); };

  return (
    <Page>
      <PageHeader
        title="Meetings"
        description="Every meeting Lumi joined, with transcripts, answers and minutes."
        actions={<Button variant="primary" icon={<Plus />} onClick={() => setJoinOpen(true)}>Join a meeting</Button>}
      />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input icon={<Search />} className="w-full sm:w-72" placeholder="Search titles, people, links…" aria-label="Search meetings" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select
          aria-label="Platform"
          className="w-40"
          value={platform}
          onValueChange={setPlatform}
          options={[{ value: "", label: "All platforms" }, { value: "google_meet", label: "Google Meet" }, { value: "teams", label: "Microsoft Teams" }, { value: "test", label: "Test rooms" }]}
        />
        <Select
          aria-label="Status"
          className="w-32"
          value={status}
          onValueChange={(v) => setStatus(v as StatusFilter)}
          options={[{ value: "all", label: "Any status" }, { value: "live", label: "Live" }, { value: "ended", label: "Ended" }, { value: "failed", label: "Failed" }]}
        />
        <Segmented<ModeFilter> aria-label="Mode" value={mode} onChange={setMode} options={[{ value: "all", label: "All" }, { value: "local", label: "This computer" }, { value: "bot", label: "Participant" }, { value: "extension", label: "Extension" }]} />
        <span className="ml-auto text-[12px] tabular-nums text-muted">{meetings ? `${list.length} of ${meetings.length}` : ""}</span>
      </div>

      <Card className="overflow-hidden">
        {meetings === undefined ? (
          <SkeletonRows rows={6} />
        ) : error && !meetings.length ? (
          <ErrorState error={error} onRetry={reload} title="Couldn't load meetings" />
        ) : meetings.length === 0 ? (
          <EmptyState icon={<Video />} title="No meetings yet" action={<Button variant="primary" icon={<Plus />} onClick={() => setJoinOpen(true)}>Join a meeting</Button>}>
            Send Lumi to a call, or open a test room to try the whole pipeline in a minute.
          </EmptyState>
        ) : list.length === 0 ? (
          <EmptyState icon={<SearchX />} title="No meetings match" action={filtered && <Button variant="outline" size="sm" onClick={clear}>Clear filters</Button>}>
            Try a different search or remove a filter.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-line text-[11.5px] text-muted">
                  <th scope="col" className="w-full px-4 py-2.5 font-medium">Meeting</th>
                  <th scope="col" className="w-px whitespace-nowrap hidden px-3 py-2.5 font-medium md:table-cell">Mode</th>
                  <th scope="col" className="w-px whitespace-nowrap px-3 py-2.5 font-medium">Status</th>
                  <th scope="col" className="w-px whitespace-nowrap hidden px-3 py-2.5 font-medium lg:table-cell">People</th>
                  <th scope="col" className="w-px whitespace-nowrap hidden px-3 py-2.5 font-medium sm:table-cell">Date</th>
                  <th scope="col" className="w-px whitespace-nowrap hidden px-3 py-2.5 text-right font-medium sm:table-cell">Duration</th>
                  <th scope="col" className="w-12 px-3 py-2.5"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.map((m) => (
                  <tr key={m.id} className="group cursor-pointer transition-colors hover:bg-hover" onClick={() => nav(`/meetings/${m.id}`)}>
                    <td className="max-w-0 px-4 py-2.5">
                      <div className="flex items-center gap-3">
                        <PlatformIcon platform={m.platform} />
                        <div className="min-w-0">
                          <Link to={`/meetings/${m.id}`} onClick={(e) => e.stopPropagation()} className="block truncate font-medium text-fg outline-none hover:underline focus-visible:underline">{meetingTitle(m)}</Link>
                          <div className="truncate text-[12px] text-muted">
                            {platformLabel(m.platform)}
                            {m.status === "failed" && m.status_detail && <span className="text-bad"> · {m.status_detail}</span>}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-2.5 md:table-cell"><ModeBadge mode={m.mode} /></td>
                    <td className="whitespace-nowrap px-3 py-2.5"><StatusBadge status={m.status} /></td>
                    <td className="hidden whitespace-nowrap px-3 py-2.5 lg:table-cell"><Participants names={m.participants ?? []} /></td>
                    <td className="hidden whitespace-nowrap px-3 py-2.5 text-muted sm:table-cell">{when(m.started_at ?? m.created_at)}</td>
                    <td className="hidden whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-muted sm:table-cell">{m.started_at ? duration(m.started_at, m.ended_at) : "—"}</td>
                    <td className="px-3 py-2.5 text-right"><RowMenu m={m} onDelete={() => setToDelete(m)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Dialog open={joinOpen} onOpenChange={setJoinOpen}>
        <DialogContent title="Join a meeting" description="Paste a Google Meet, Microsoft Teams or Zoom link. Lumi joins as a participant." className="max-w-lg">
          <div className="pb-4"><JoinMeetingForm compact onDone={() => setJoinOpen(false)} /></div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        danger
        title="Delete this meeting?"
        description={toDelete && <>“{meetingTitle(toDelete)}” and its transcript, answers, summary and memory will be removed from this server. This cannot be undone.</>}
        confirmLabel="Delete meeting"
        onConfirm={async () => {
          if (!toDelete) return;
          try {
            await api.remove(toDelete.id);
            remove(toDelete.id);
            toast.success("Meeting deleted");
          } catch (e) {
            toast.error("Couldn't delete the meeting", e);
            throw e;
          }
        }}
      />
    </Page>
  );
}
