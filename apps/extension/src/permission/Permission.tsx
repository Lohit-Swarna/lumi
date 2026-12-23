import { useEffect, useState } from "react";
import { Check, Mic } from "lucide-react";
import { Button, Logo, Spinner } from "../ui/components";
import { useSettings, useTheme } from "../ui/hooks";
import { micPermission, requestMicAccess, type MicPermission } from "../ui/mic";

/** One-time microphone grant for the extension origin (the offscreen document cannot prompt). */
export function Permission() {
  const [settings] = useSettings();
  useTheme(settings.theme);
  const [state, setState] = useState<MicPermission>("unknown");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void micPermission().then(setState);
  }, []);

  async function grant() {
    setBusy(true);
    setError("");
    const r = await requestMicAccess();
    if (!r.ok) setError(r.error ?? "");
    setState(await micPermission());
    setBusy(false);
  }

  const granted = state === "granted";
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-6 text-fg">
      <div className="w-full max-w-[400px] rounded-lg border border-line bg-surface-1 p-6 mm-shadow">
        <div className="flex items-center gap-2.5">
          <Logo size={26} />
          <div className="text-[14px] font-semibold">Microphone access</div>
        </div>
        <p className="mt-3 text-[12.5px] leading-[1.55] text-muted">
          Tab capture only records what the meeting plays, so your own voice is missing from the transcript. Allow MeetMind to use your microphone to include it.
          The audio goes only to your backend, and only while a session runs.
        </p>
        <div className="mt-5">
          {granted ? (
            <div className="flex items-center gap-2 text-[13px] text-ok">
              <Check size={16} strokeWidth={2} /> Granted. You can close this tab; the next session includes your microphone.
            </div>
          ) : (
            <Button variant="primary" size="lg" className="w-full" onClick={grant} disabled={busy}>
              {busy ? <Spinner size={13} /> : <Mic size={14} strokeWidth={1.75} />}
              Allow microphone
            </Button>
          )}
          {error && <p className="mt-3 text-[12px] text-bad">{error}</p>}
        </div>
      </div>
    </div>
  );
}
