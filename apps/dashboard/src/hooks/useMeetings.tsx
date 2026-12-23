import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { subscribe } from "../lib/events";
import type { Meeting } from "../lib/types";

interface MeetingsCtx { meetings: Meeting[] | undefined; error: unknown; reload: () => Promise<void>; remove: (id: string) => void; upsert: (m: Meeting) => void }
const Ctx = createContext<MeetingsCtx | null>(null);

/** One shared, live-updated list of meetings for the sidebar, command palette and pages. */
export function MeetingsProvider({ children, enabled }: { children: ReactNode; enabled: boolean }) {
  const [meetings, setMeetings] = useState<Meeting[] | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);

  const reload = useCallback(async () => {
    try {
      const list = await api.meetings();
      setMeetings([...list].sort((a, b) => b.created_at.localeCompare(a.created_at)));
      setError(null);
    } catch (e) {
      setError(e);
      setMeetings((m) => m ?? []);
    }
  }, []);

  const upsert = useCallback((m: Meeting) => {
    setMeetings((list) => {
      if (!list) return [m];
      const i = list.findIndex((x) => x.id === m.id);
      if (i === -1) return [m, ...list];
      const next = list.slice();
      next[i] = { ...next[i], ...m };
      return next;
    });
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void reload();
    return subscribe("*", (e) => {
      if (e.type === "status") upsert(e.data);
      if (e.type === "summary") setMeetings((list) => list?.map((m) => (m.id === e.meeting_id ? { ...m, summary: e.data } : m)));
    });
  }, [enabled, reload, upsert]);

  const remove = useCallback((id: string) => setMeetings((l) => l?.filter((m) => m.id !== id)), []);

  return <Ctx.Provider value={{ meetings, error, reload, remove, upsert }}>{children}</Ctx.Provider>;
}

export function useMeetings(): MeetingsCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useMeetings outside MeetingsProvider");
  return c;
}
