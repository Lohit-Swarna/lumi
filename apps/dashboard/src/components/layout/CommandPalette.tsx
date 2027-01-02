import { Command } from "cmdk";
import * as D from "@radix-ui/react-dialog";
import { CornerDownLeft, FlaskConical, Moon, ScrollText, SearchCheck, Sun, Video } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMeetings } from "../../hooks/useMeetings";
import { useTheme } from "../../hooks/useTheme";
import { api } from "../../lib/api";
import { isActive, meetingTitle, relative } from "../../lib/format";
import { Dot } from "../ui/badge";
import { Kbd } from "../ui/kbd";
import { toast } from "../ui/toast";
import { NAV } from "./nav";

const itemCls =
  "flex h-9 cursor-default select-none items-center gap-2.5 rounded-sm px-2.5 text-[13px] text-fg outline-none data-[selected=true]:bg-hover [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted";
const groupCls = "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-faint";

export function useCommandShortcut(setOpen: (fn: (o: boolean) => boolean) => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [setOpen]);
}

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const nav = useNavigate();
  const { meetings, upsert } = useMeetings();
  const { resolved, toggle } = useTheme();
  const go = (to: string) => {
    onOpenChange(false);
    nav(to);
  };
  const [query, setQuery] = useState("");
  const list = meetings ?? [];
  const sorted = [...list.filter((m) => isActive(m.status)), ...list.filter((m) => !isActive(m.status))].slice(0, 30);

  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-overlay data-[state=open]:animate-[fade-in_140ms_var(--mm-ease)]" />
        <D.Content
          aria-label="Command palette"
          className="fixed left-1/2 top-[12vh] z-50 w-[calc(100vw-2rem)] max-w-[600px] -translate-x-1/2 overflow-hidden rounded-lg border border-line-strong bg-surface-1 shadow-elevated outline-none data-[state=open]:animate-[dialog-in_180ms_var(--mm-ease)]"
        >
          <D.Title className="sr-only">Command palette</D.Title>
          <D.Description className="sr-only">Jump to a page or a meeting, or run an action.</D.Description>
          <Command loop className="flex flex-col">
            <div className="flex items-center border-b border-line px-4">
              <Command.Input autoFocus value={query} onValueChange={setQuery} placeholder="Jump to a page, meeting or action…" className="h-12 w-full bg-transparent text-[14px] text-fg outline-none placeholder:text-faint" />
              <Kbd>esc</Kbd>
            </div>
            <Command.List className="scroll-thin max-h-[min(420px,60vh)] overflow-y-auto p-1.5">
              <Command.Empty className="py-10 text-center text-[13px] text-muted">No results</Command.Empty>
              {query.trim() && (
                <Command.Group heading="Search" className={groupCls}>
                  <Command.Item value={`search all meetings ${query}`} onSelect={() => { go(`/search?q=${encodeURIComponent(query.trim())}`); setQuery(""); }} className={itemCls}>
                    <SearchCheck strokeWidth={1.75} />Search all meetings for “{query.trim()}”
                  </Command.Item>
                </Command.Group>
              )}
              {NAV.map((s) => (
                <Command.Group key={s.title || "pages"} heading={s.title || "Pages"} className={groupCls}>
                  {s.items.map(({ to, label, icon: Icon, keywords }) => (
                    <Command.Item key={to} value={`${label} ${keywords ?? ""}`} onSelect={() => go(to)} className={itemCls}>
                      <Icon strokeWidth={1.75} />{label}
                    </Command.Item>
                  ))}
                </Command.Group>
              ))}
              {sorted.length > 0 && (
                <Command.Group heading="Meetings" className={groupCls}>
                  {sorted.map((m) => (
                    <Command.Item key={m.id} value={`meeting ${meetingTitle(m)} ${m.id}`} onSelect={() => go(`/meetings/${m.id}`)} className={itemCls}>
                      {isActive(m.status) ? <span className="flex size-4 items-center justify-center"><Dot tone="green" pulse /></span> : <Video />}
                      <span className="truncate">{meetingTitle(m)}</span>
                      <span className="ml-auto shrink-0 text-[11.5px] text-faint">{isActive(m.status) ? "Live" : relative(m.created_at)}</span>
                    </Command.Item>
                  ))}
                  {sorted.slice(0, 5).map((m) => (
                    <Command.Item key={`t-${m.id}`} value={`transcript ${meetingTitle(m)} ${m.id}`} onSelect={() => go(`/transcripts/${m.id}`)} className={itemCls}>
                      <ScrollText /><span className="truncate">Transcript: {meetingTitle(m)}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              <Command.Group heading="Actions" className={groupCls}>
                <Command.Item value="toggle theme dark light appearance" onSelect={() => { toggle(); onOpenChange(false); }} className={itemCls}>
                  {resolved === "dark" ? <Sun /> : <Moon />}Switch to {resolved === "dark" ? "light" : "dark"} theme
                </Command.Item>
                <Command.Item
                  value="open test room meet simulate"
                  onSelect={async () => {
                    onOpenChange(false);
                    try {
                      const m = await api.startTest("meet");
                      upsert(m);
                      nav(`/meetings/${m.id}`);
                    } catch (e) {
                      toast.error("Couldn't open a test room", e);
                    }
                  }}
                  className={itemCls}
                >
                  <FlaskConical />Open a test room
                </Command.Item>
              </Command.Group>
            </Command.List>
            <div className="flex items-center gap-3 border-t border-line px-4 py-2 text-[11.5px] text-faint">
              <span className="inline-flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> to navigate</span>
              <span className="inline-flex items-center gap-1"><Kbd><CornerDownLeft className="size-3" /></Kbd> to open</span>
            </div>
          </Command>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
