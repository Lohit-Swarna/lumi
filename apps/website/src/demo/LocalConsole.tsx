import { ArrowUp, CircleCheck, KeyRound, LoaderCircle, RefreshCw, ServerOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { LogoMark } from "../components/Logo";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { CodeBlock } from "../components/ui/CodeBlock";
import { LOCAL_API_URL } from "../config";
import { cn } from "../lib/cn";
import { askLocalServer, detectLocalServer, type Detection, type LiveAnswer } from "./localServer";
import { CitedText, SourceCard } from "./parts";

const SUGGESTIONS = [
  "What's the latest stable version of Python?",
  "Which index types does pgvector support?",
  "Translate 'see you on Thursday' into Hindi",
];

/**
 * Real answers from the visitor's own backend. Everything here is a request to LOCAL_API_URL only;
 * the token (if any) lives in component state and is never stored.
 */
export function LocalConsole() {
  const [detection, setDetection] = useState<Detection | null>(null);
  const [checking, setChecking] = useState(false);
  const [token, setToken] = useState("");
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<LiveAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const alive = useRef(true);

  const check = useCallback(async (tok?: string) => {
    setChecking(true);
    const d = await detectLocalServer(LOCAL_API_URL, { timeoutMs: 1500, token: tok || undefined });
    if (!alive.current) return;
    setDetection(d);
    setChecking(false);
  }, []);

  useEffect(() => {
    alive.current = true;
    void check();
    return () => {
      alive.current = false;
    };
  }, [check]);

  const ask = async (e?: FormEvent) => {
    e?.preventDefault();
    const q = question.trim();
    if (!q || asking) return;
    setAsking(true);
    setError(null);
    setResult(null);
    setSelected(null);
    try {
      const r = await askLocalServer(LOCAL_API_URL, q, { token: token || undefined });
      if (alive.current) setResult(r);
    } catch (err) {
      if (alive.current) setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      if (alive.current) setAsking(false);
    }
  };

  const online = detection?.status === "online";

  return (
    <div className="grid min-h-[560px] lg:grid-cols-[1fr_1.15fr]">
      <div className="border-b border-line p-5 sm:p-6 lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-fg">Your server</h3>
          <Button size="sm" variant="ghost" onClick={() => check(token)} disabled={checking}>
            <RefreshCw size={13} strokeWidth={1.75} className={cn(checking && "animate-spin")} />
            Check again
          </Button>
        </div>
        <div className="mt-3 flex items-center gap-2 rounded-md border border-line bg-surface-2 px-3 py-2.5">
          <span className="font-mono text-[12.5px] text-fg">{LOCAL_API_URL}</span>
          <span className="ml-auto" aria-live="polite">
            {checking || !detection ? (
              <Badge>
                <LoaderCircle size={11} className="animate-spin" /> Checking
              </Badge>
            ) : detection.status === "online" ? (
              <Badge tone="ok">
                <CircleCheck size={11} /> Connected
              </Badge>
            ) : detection.status === "auth_required" ? (
              <Badge tone="warn">
                <KeyRound size={11} /> Token required
              </Badge>
            ) : (
              <Badge>
                <ServerOff size={11} /> Not reachable
              </Badge>
            )}
          </span>
        </div>

        {detection?.status === "online" && (
          <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[12.5px]">
            <dt className="text-faint">Version</dt>
            <dd className="font-mono text-muted">{detection.health.version ?? "unknown"}</dd>
            <dt className="text-faint">Language model</dt>
            <dd className="font-mono text-muted">{detection.health.llm ?? "unknown"}</dd>
            <dt className="text-faint">Web search</dt>
            <dd className="text-muted">{detection.health.search === null ? "unknown" : detection.health.search ? "available" : "not available"}</dd>
          </dl>
        )}

        {detection?.status === "auth_required" && (
          <form
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              void check(token);
            }}
          >
            <label htmlFor="mm-token" className="text-[12.5px] text-muted">
              Your server has <code className="font-mono text-fg">MA_API_TOKEN</code> set. Paste it to continue; it stays in
              this tab and is sent only to {LOCAL_API_URL}.
            </label>
            <div className="mt-2 flex gap-2">
              <input
                id="mm-token"
                type="password"
                autoComplete="off"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="h-9 min-w-0 flex-1 rounded-md border border-line bg-surface-2 px-3 font-mono text-[12.5px] text-fg outline-none placeholder:text-faint focus:border-violet/60"
                placeholder="API token"
              />
              <Button size="md" variant="secondary" type="submit" disabled={!token}>
                Connect
              </Button>
            </div>
          </form>
        )}

        {detection?.status === "offline" && !checking && (
          <div className="mt-5 space-y-4 text-[13.5px] leading-relaxed text-muted">
            <p>
              {detection.reason === "http"
                ? `Something answered on port 8000, but with HTTP ${detection.httpStatus}. Is it a MeetMind AI server?`
                : "No MeetMind AI server answered from this browser. Start one on this machine and check again:"}
            </p>
            <CodeBlock
              title="Start the backend"
              lines={[{ text: "docker compose up -d" }, { text: "# or, without models: see Install > Local development", kind: "comment" }]}
            />
            <p className="text-[12.5px] text-faint">
              If the server is running and this still fails, the browser may be blocking the request: allow this site's
              origin in <code className="font-mono">MA_CORS_ORIGINS</code>, accept the browser's prompt for local network
              access if one appears, or open the demo from <code className="font-mono">http://localhost</code>. Nothing is
              simulated in this mode.
            </p>
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-col p-5 sm:p-6">
        <form onSubmit={ask} className={cn("transition-opacity", !online && "pointer-events-none opacity-50")} aria-disabled={!online}>
          <label htmlFor="mm-question" className="text-[13px] font-medium text-fg">
            Ask your assistant
          </label>
          <div className="mt-2 flex gap-2">
            <input
              id="mm-question"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={!online}
              maxLength={2000}
              placeholder="Type a question"
              className="h-10 min-w-0 flex-1 rounded-md border border-line bg-surface-2 px-3 text-[14px] text-fg outline-none placeholder:text-faint focus:border-violet/60"
            />
            <Button type="submit" size="md" disabled={!online || !question.trim() || asking} aria-label="Ask">
              {asking ? <LoaderCircle size={15} className="animate-spin" /> : <ArrowUp size={15} strokeWidth={2} />}
            </Button>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                disabled={!online}
                onClick={() => setQuestion(s)}
                className="rounded-sm border border-line px-2 py-1 text-left text-[12px] text-muted transition-colors hover:border-line-strong hover:text-fg"
              >
                {s}
              </button>
            ))}
          </div>
        </form>

        <div className="mt-6 flex-1" aria-live="polite">
          {!online && (
            <p className="text-[13px] text-faint">Connect a local server to ask real questions. Answers come only from your machine.</p>
          )}
          {asking && (
            <div className="flex items-center gap-2 text-[13px] text-muted">
              <LoaderCircle size={14} className="animate-spin" /> Your server is working on it. With web search this can take
              a few seconds on a CPU.
            </div>
          )}
          {error && <p className="rounded-md border border-bad/30 bg-bad/10 px-3 py-2 text-[13px] text-bad">{error}</p>}
          {result && (
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-2 text-[13px] font-medium text-fg">
                  <LogoMark size={18} /> Live answer
                </span>
                {result.usedSearch ? <Badge tone="blue">web search</Badge> : <Badge>no search</Badge>}
                {result.latencyMs !== null && <span className="font-mono text-[11.5px] text-faint">{(result.latencyMs / 1000).toFixed(1)} s</span>}
              </div>
              {result.error && <p className="mt-2 text-[12.5px] text-warn">{result.error}</p>}
              <p className="mt-3 whitespace-pre-wrap text-[15px] leading-relaxed text-fg">
                <CitedText
                  text={result.answer}
                  available={result.sources.map((s) => s.index)}
                  onCite={(n) => {
                    setSelected(n);
                    document.getElementById(`live-source-${n}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
                  }}
                />
              </p>
              {result.sources.length > 0 && (
                <div className="mt-5 space-y-2">
                  {result.sources.map((s) => (
                    <div key={s.index} id={`live-source-${s.index}`}>
                      <SourceCard source={s} selected={selected === s.index} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
