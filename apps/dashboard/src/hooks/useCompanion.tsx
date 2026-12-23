import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from "react";
import { Mascot } from "../components/Logo";
import { toast } from "../components/ui/toast";
import { api } from "../lib/api";
import { appLabel, applyDetectionEvent, applySetupEvent, isPending, sortDetections } from "../lib/companion";
import { useEvents } from "../lib/events";
import type { Detection, DetectionAction, DetectionResult, SetupStatus } from "../lib/types";
import { useApi, type ApiState } from "./useApi";

interface CompanionCtx {
  detections: ApiState<Detection[]>;
  setup: ApiState<SetupStatus>;
  /** Answer a detection (Join / Not now / ...). Updates the list and closes its prompt. */
  respond: (d: Detection, action: DetectionAction, extra?: { snooze_minutes?: number }) => Promise<DetectionResult>;
}

const Ctx = createContext<CompanionCtx | null>(null);

/**
 * Lumi's companion state for the whole app: recent meeting detections, the first-run setup status and the
 * live "Hey, can I join in?" prompt. The prompt matters when the dashboard is open in a browser without the
 * desktop app: whoever answers first (desktop app, extension or here) wins, and the others close their
 * prompt when `detection_updated` arrives.
 */
export function CompanionProvider({ children }: { children: ReactNode }) {
  const detections = useApi(async () => sortDetections(await api.detections()), []);
  const setup = useApi(() => api.setupStatus(), []);
  const prompts = useRef(new Map<string, number>());
  const { setData: setDetections } = detections;

  const closePrompt = useCallback((id: string) => {
    const t = prompts.current.get(id);
    if (t !== undefined) toast.dismiss(t);
    prompts.current.delete(id);
  }, []);

  const respond = useCallback(
    async (d: Detection, action: DetectionAction, extra: { snooze_minutes?: number } = {}) => {
      const r = await api.respondDetection(d.id, { action, ...extra });
      closePrompt(d.id);
      const updated: Detection = { ...d, ...r.detection, status: r.detection?.status ?? (action === "join" || action === "always_app" ? "joined" : action === "snooze" ? "snoozed" : "declined") };
      setDetections((prev) => sortDetections((prev ?? []).map((x) => (x.id === d.id ? updated : x))));
      return r;
    },
    [closePrompt, setDetections],
  );

  const respondRef = useRef(respond);
  useEffect(() => {
    respondRef.current = respond;
  });

  const showPrompt = useCallback((d: Detection) => {
    if (prompts.current.has(d.id)) return;
    const left = Date.parse(d.expires_at) - Date.now();
    const answer = async (action: DetectionAction) => {
      try {
        const r = await respondRef.current(d, action);
        if (action === "join") toast.success(`Lumi is joining${d.title ? ` “${d.title}”` : ""}`, r.meeting ? "It shows up under Live meetings in a moment." : undefined);
      } catch (e) {
        toast.error(action === "join" ? "Lumi couldn't join" : "Couldn't send your answer", e);
      }
    };
    const id = toast({
      icon: <Mascot state="asking" className="-ml-0.5 size-8" />,
      title: "Hey, can I join in?",
      description: <>{appLabel(d.app)}{d.title ? <> · <span className="text-fg">{d.title}</span></> : null}</>,
      duration: Math.max(5000, Number.isFinite(left) ? left : 45_000),
      actions: [
        { label: "Join", primary: true, onClick: () => answer("join") },
        { label: "Not now", onClick: () => answer("decline") },
      ],
    });
    prompts.current.set(d.id, id);
  }, []);

  useEvents("*", (e) => {
    if (e.type === "meeting_detected" || e.type === "detection_updated") {
      setDetections((prev) => applyDetectionEvent(prev ?? [], e));
      const d = e.data;
      if (!d?.id) return;
      if (e.type === "meeting_detected" && isPending(d)) showPrompt(d);
      else if (!isPending(d)) closePrompt(d.id);
      if (e.type === "meeting_detected" && (d.decision === "join" || d.decision === "quiet"))
        toast.info(d.decision === "quiet" ? "Lumi joined quietly" : "Lumi joined", `${appLabel(d.app)}${d.title ? ` · ${d.title}` : ""}. ${d.reason}`);
    } else if (e.type === "setup_progress" || e.type === "setup_done") {
      setup.setData((prev) => applySetupEvent(prev, e));
      if (e.type === "setup_done" && e.data?.ready) toast.success("Lumi is ready", "Everything it needs is on this computer now.");
    }
  });

  return <Ctx.Provider value={{ detections, setup, respond }}>{children}</Ctx.Provider>;
}

export function useCompanion(): CompanionCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useCompanion outside CompanionProvider");
  return c;
}



