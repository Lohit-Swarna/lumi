import { ArrowRight, FlaskConical, Link2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
import { useMeetings } from "../hooks/useMeetings";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { toast } from "./ui/toast";

function guessPlatform(url: string): "google_meet" | "teams" | "" {
  const u = url.trim().toLowerCase();
  if (/meet\.google\.com|^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(u)) return "google_meet";
  if (/teams\.(microsoft|live)\.com/.test(u)) return "teams";
  return "";
}

/** Paste a link to send the bot; or open a built-in test room. Uses existing endpoints only. */
export function JoinMeetingForm({ className, onDone, compact }: { className?: string; onDone?: () => void; compact?: boolean }) {
  const nav = useNavigate();
  const { upsert } = useMeetings();
  const [url, setUrl] = useState("");
  const [botName, setBotName] = useState("");
  const [busy, setBusy] = useState<"" | "join" | "meet" | "teams">("");
  const [error, setError] = useState("");
  const platform = guessPlatform(url);

  async function join(e: FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy("join");
    setError("");
    try {
      const m = await api.start({ url: url.trim(), ...(botName.trim() ? { bot_name: botName.trim() } : {}) });
      upsert(m);
      toast.success("Assistant is joining", "It appears in the meeting in a few seconds.");
      onDone?.();
      nav(`/meetings/${m.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function test(kind: "meet" | "teams") {
    setBusy(kind);
    setError("");
    try {
      const m = await api.startTest(kind, botName.trim());
      upsert(m);
      onDone?.();
      nav(`/meetings/${m.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className={className}>
      <form onSubmit={join} className="space-y-2">
        <div className={cn("flex flex-col gap-2", !compact && "sm:flex-row")}>
          <Input
            icon={<Link2 />}
            className="min-w-0 flex-1"
            placeholder="meet.google.com/abc-defg-hij or a Teams link"
            aria-label="Meeting link"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <div className="flex gap-2">
            <Input className={cn(compact ? "flex-1" : "w-28")} placeholder="Name: Nova" aria-label="Assistant name" value={botName} maxLength={60} onChange={(e) => setBotName(e.target.value)} />
            <Button type="submit" variant="primary" loading={busy === "join"} disabled={!url.trim()} icon={<ArrowRight />} className="flex-row-reverse">Join</Button>
          </div>
        </div>
        <div className="flex min-h-4 items-center text-[12px] text-muted">
          {error ? <span className="text-bad">{error}</span>
            : platform === "teams" ? <span className="text-warn">Teams joins need anonymous join allowed by the organiser.</span>
            : platform === "google_meet" ? <span>Google Meet link detected. Admit the assistant from the lobby.</span>
            : <span>The assistant joins as a participant and transcribes on your own server.</span>}
        </div>
      </form>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3 text-[12.5px] text-muted">
        <span className="inline-flex flex-1 items-center gap-2 whitespace-nowrap"><FlaskConical className="size-3.5" aria-hidden />No call handy? Open a test room</span>
        <span className="flex gap-2">
          <Button size="sm" variant="outline" loading={busy === "meet"} onClick={() => test("meet")}>Meet-style</Button>
          <Button size="sm" variant="outline" loading={busy === "teams"} onClick={() => test("teams")}>Teams-style</Button>
        </span>
      </div>
    </div>
  );
}
