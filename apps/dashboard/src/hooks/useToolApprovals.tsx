import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError } from "../lib/api";
import { useEvents } from "../lib/events";
import { isActive } from "../lib/format";
import type { LiveEvent, ToolApproval, ToolGrant } from "../lib/types";
import { useMeetings } from "./useMeetings";

/** Pure: apply a `tool_approval` / `tool_approval_resolved` event to the pending list. */
export function applyApprovalEvent(list: ToolApproval[], e: LiveEvent): ToolApproval[] {
  if (e.type === "tool_approval") {
    const a = { ...e.data, meeting_id: e.data.meeting_id || e.meeting_id };
    if (!a.id) return list;
    if (a.decision || (a.status && a.status !== "pending")) return list.filter((x) => x.id !== a.id);
    return [...list.filter((x) => x.id !== a.id), a];
  }
  if (e.type === "tool_approval_resolved") return list.filter((x) => x.id !== e.data?.id);
  return list;
}

/** Approvals that are still waiting (not past `expires_at`). */
export function stillPending(list: ToolApproval[], now = Date.now()): ToolApproval[] {
  return list.filter((a) => {
    const t = Date.parse(a.expires_at);
    return !Number.isFinite(t) || t > now;
  });
}

interface ApprovalsCtx {
  /** Pending approvals across all meetings, oldest first. */
  pending: ToolApproval[];
  decide: (a: ToolApproval, decision: ToolGrant) => Promise<void>;
  /** Drop one locally (e.g. once its countdown runs out). */
  drop: (id: string) => void;
}

const Ctx = createContext<ApprovalsCtx | null>(null);

/**
 * Lumi's pending "may I search the web?" questions for every live meeting. Loaded once per live meeting
 * (GET .../tool-approvals) and kept up to date from the event stream, so any page can show them.
 */
export function ToolApprovalsProvider({ children }: { children: ReactNode }) {
  const { meetings } = useMeetings();
  const [list, setList] = useState<ToolApproval[]>([]);
  const liveIds = useMemo(() => (meetings ?? []).filter((m) => isActive(m.status)).map((m) => m.id).sort().join(","), [meetings]);

  useEffect(() => {
    if (!liveIds) return;
    let gone = false;
    for (const id of liveIds.split(",")) {
      api
        .toolApprovals(id)
        .then((found) => {
          if (gone || !Array.isArray(found)) return;
          setList((prev) => {
            const rest = prev.filter((x) => x.meeting_id !== id);
            return [...rest, ...found.filter((a) => !a.decision).map((a) => ({ ...a, meeting_id: a.meeting_id || id }))];
          });
        })
        .catch(() => {
          /* older servers have no tool approvals */
        });
    }
    return () => {
      gone = true;
    };
  }, [liveIds]);

  useEvents("*", (e) => {
    if (e.type === "tool_approval" || e.type === "tool_approval_resolved") setList((prev) => applyApprovalEvent(prev, e));
  });

  const drop = useCallback((id: string) => setList((prev) => prev.filter((x) => x.id !== id)), []);
  const decide = useCallback(
    async (a: ToolApproval, decision: ToolGrant) => {
      try {
        await api.decideToolApproval(a.meeting_id, a.id, decision);
      } catch (e) {
        // Already answered elsewhere, or it timed out: nothing left to decide here.
        if (e instanceof ApiError && [404, 409, 410].includes(e.status)) drop(a.id);
        throw e;
      }
      drop(a.id);
    },
    [drop],
  );

  const value = useMemo(() => ({ pending: list, decide, drop }), [list, decide, drop]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const EMPTY: ApprovalsCtx = { pending: [], decide: async () => {}, drop: () => {} };

/** Works outside the provider too (returns nothing pending), so isolated views and tests stay simple. */
export function useToolApprovals(): ApprovalsCtx {
  return useContext(Ctx) ?? EMPTY;
}
