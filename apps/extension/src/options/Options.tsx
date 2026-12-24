import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Building2, Check, ChevronRight, Eye, EyeOff, FlaskConical, Mic, Plug, Shield, SlidersHorizontal, Sun, TriangleAlert } from "lucide-react";
import { Banner, Button, Dot, ICON, Logo, Segmented, Spinner, Toggle, cx } from "../ui/components";
import { useLumi, useSettings, useTheme } from "../ui/hooks";
import { LumiStatusLine } from "../ui/LumiStatus";
import { POLICY_OPTIONS } from "../ui/policy";
import { micPermission, requestMicAccess, type MicPermission } from "../ui/mic";
import { testConnection, type ConnectionReport } from "../shared/backend";
import { isLocalUrl, normalizeBaseUrl, originPattern, sanitizeSettings, saveSettings, type Settings, type ThemePref } from "../shared/settings";
import { sendToWorker } from "../shared/messages";

function Section({ icon, title, description, children }: { icon: ReactNode; title: string; description?: string; children: ReactNode }) {
  return (
    <section className="grid grid-cols-1 gap-4 border-t border-line py-7 first:border-t-0 md:grid-cols-[200px_1fr]">
      <div>
        <div className="flex items-center gap-2 text-[13px] font-semibold text-fg">
          <span className="text-muted">{icon}</span>
          {title}
        </div>
        {description && <p className="mt-1 text-[12px] leading-[1.5] text-muted">{description}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block py-2">
      <span className="mb-1.5 block text-[12.5px] font-medium text-fg">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[11.5px] leading-[1.45] text-muted">{hint}</span>}
    </label>
  );
}

const inputCls =
  "h-8 w-full rounded-sm border border-line-strong bg-surface-1 px-2.5 text-[13px] text-fg outline-none transition-colors mm-ease placeholder:text-faint focus:border-violet/60 focus:shadow-[0_0_0_3px_var(--mm-violet-soft)]";

function ReportLine({ tone, label, value }: { tone: "ok" | "warn" | "bad" | "idle"; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-[12px]">
      <span className="text-muted">{label}</span>
      <span className="flex items-center gap-1.5 text-fg">
        <Dot tone={tone} />
        {value}
      </span>
    </div>
  );
}

export function Options() {
  const [stored, , loaded] = useSettings();
  const [draft, setDraft] = useState<Settings>(stored);
  const [showToken, setShowToken] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [report, setReport] = useState<ConnectionReport | null>(null);
  const [testing, setTesting] = useState(false);
  const [mic, setMic] = useState<MicPermission>("unknown");
  const [micError, setMicError] = useState("");
  const [itOpen, setItOpen] = useState(false);
  useTheme(draft.theme);
  const lumi = useLumi(stored, loaded);

  useEffect(() => {
    if (loaded) {
      setDraft(stored);
      if (stored.backendUrl) setItOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);
  useEffect(() => {
    void micPermission().then(setMic);
  }, []);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 2500);
    return () => clearTimeout(t);
  }, [saved]);

  const dirty = useMemo(() => JSON.stringify(sanitizeSettings(draft)) !== JSON.stringify(stored), [draft, stored]);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => {
    setSaved(false);
    setDraft((d) => ({ ...d, [k]: v }));
  };

  async function save() {
    setSaveError("");
    // empty team address: use Lumi on this computer
    const backendUrl = draft.backendUrl.trim() ? normalizeBaseUrl(draft.backendUrl) : "";
    if (draft.backendUrl.trim() && !backendUrl) {
      setSaveError("That team address doesn't look right. Copy it again from your IT team.");
      return;
    }
    const dashboardUrl = draft.dashboardUrl.trim() ? normalizeBaseUrl(draft.dashboardUrl) : "";
    setSaving(true);
    try {
      if (backendUrl && !isLocalUrl(backendUrl)) {
        // must run inside the click's user gesture: request before any other await
        const pattern = originPattern(backendUrl)!;
        const granted = await chrome.permissions.request({ origins: [pattern] });
        if (!granted) {
          setSaveError("Chrome needs your OK to reach your team's Lumi. Nothing was saved.");
          return;
        }
      }
      const next = await saveSettings({ ...draft, backendUrl, dashboardUrl });
      setDraft(next);
      setSaved(true);
      void sendToWorker({ target: "sw", kind: "settings/changed" }).catch(() => undefined);
    } finally {
      setSaving(false);
    }
  }

  async function runTest() {
    setTesting(true);
    setReport(null);
    const backendUrl = normalizeBaseUrl(draft.backendUrl);
    const r = await testConnection({ backendUrl, apiToken: draft.apiToken.trim() });
    setReport(r);
    setTesting(false);
  }

  async function grantMic() {
    setMicError("");
    const r = await requestMicAccess();
    if (!r.ok) setMicError(r.error ?? "");
    setMic(await micPermission());
  }

  if (!loaded) return null;

  return (
    <div className="min-h-screen bg-bg pb-28 text-fg">
      <div className="mx-auto max-w-[820px] px-8">
        <header className="flex items-center justify-between py-8">
          <div className="flex items-center gap-3">
            <Logo size={30} />
            <div>
              <h1 className="text-[17px] font-semibold tracking-[-0.015em]">Lumi settings</h1>
              <p className="text-[12.5px] text-muted">Lumi in Google Meet. It works with the Lumi app on this computer.</p>
            </div>
          </div>
        </header>

        <Section icon={<Plug {...ICON} />} title="Lumi on this computer" description="The extension finds the Lumi app by itself. There is nothing to set up.">
          <div className="rounded-md border border-line bg-surface-1 px-3 py-3">
            <LumiStatusLine lumi={lumi} />
            {lumi.pairing.status === "paired" && !lumi.team && (
              <div className="mt-2.5">
                <Button size="sm" onClick={() => lumi.refresh(true)} disabled={lumi.busy}>
                  {lumi.busy && <Spinner size={11} />}
                  Check again
                </Button>
              </div>
            )}
          </div>
          <p className="mt-2 text-[11.5px] leading-[1.45] text-muted">Who is signed in is managed in the Lumi app.</p>

          <div className="mt-5 rounded-md border border-line">
            <button
              type="button"
              aria-expanded={itOpen}
              onClick={() => setItOpen((v) => !v)}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[12.5px] font-medium text-fg"
            >
              <ChevronRight size={14} strokeWidth={1.75} className={cx("text-muted transition-transform mm-ease", itOpen && "rotate-90")} />
              <Building2 size={14} strokeWidth={1.75} className="text-muted" />
              For IT teams
              {stored.backendUrl && <span className="ml-auto text-[11.5px] font-normal text-muted">In use</span>}
            </button>
            {itOpen && (
              <div className="border-t border-line px-3 pb-3 pt-1">
                <p className="pt-2 text-[11.5px] leading-[1.45] text-muted">
                  Only if your IT team runs a shared Lumi and gave you its address. Leave this empty to use Lumi on this computer.
                </p>
                <Field label="Team address">
                  <input className={inputCls} value={draft.backendUrl} onChange={(e) => set("backendUrl", e.target.value)} spellCheck={false} placeholder="From your IT team" aria-label="Team address" />
                </Field>
                <Field label="Access code" hint="Stays in this browser and is never synced.">
                  <div className="relative">
                    <input
                      className={cx(inputCls, "pr-9 font-mono text-[12.5px]")}
                      type={showToken ? "text" : "password"}
                      value={draft.apiToken}
                      onChange={(e) => set("apiToken", e.target.value)}
                      spellCheck={false}
                      autoComplete="off"
                      placeholder="Not set"
                      aria-label="Access code"
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken((v) => !v)}
                      className="absolute right-1 top-1 inline-flex h-6 w-6 items-center justify-center rounded-sm text-muted hover:text-fg"
                      aria-label={showToken ? "Hide access code" : "Show access code"}
                    >
                      {showToken ? <EyeOff size={14} strokeWidth={1.75} /> : <Eye size={14} strokeWidth={1.75} />}
                    </button>
                  </div>
                </Field>
                {draft.backendUrl.trim() && (
                  <div className="mt-2 rounded-md border border-line bg-surface-1 px-3 py-2">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[12.5px] font-medium">Check the connection</span>
                      <Button size="sm" onClick={runTest} disabled={testing}>
                        {testing && <Spinner size={11} />}
                        {testing ? "Checking" : "Check"}
                      </Button>
                    </div>
                    {report && (
                      <div className="mt-1 divide-y divide-line">
                        <ReportLine tone={report.reachable ? "ok" : "bad"} label="Your team's Lumi" value={report.reachable ? "Answering" : "Not answering"} />
                        {report.reachable && (
                          <ReportLine
                            tone={report.authOk === true ? "ok" : report.authOk === false ? "bad" : "idle"}
                            label="Access code"
                            value={report.authOk === true ? (report.authRequired ? "Accepted" : "Not needed") : report.authOk === false ? (draft.apiToken ? "Not accepted" : "Needed") : "Not checked"}
                          />
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </Section>

        <Section icon={<SlidersHorizontal {...ICON} />} title="Assistant" description="Used when Lumi starts in a meeting.">
          <Field label="Assistant name">
            <input className={cx(inputCls, "max-w-[260px]")} value={draft.botName} onChange={(e) => set("botName", e.target.value)} maxLength={60} />
          </Field>
          <div className="py-2">
            <span className="mb-1.5 block text-[12.5px] font-medium">Response policy</span>
            <div className="max-w-[420px]">
              <Segmented label="Response policy" value={draft.responsePolicy} options={POLICY_OPTIONS} onChange={(v) => set("responsePolicy", v)} />
            </div>
            <p className="mt-1.5 text-[11.5px] text-muted">{POLICY_OPTIONS.find((p) => p.value === draft.responsePolicy)?.hint}</p>
          </div>
          <div className="divide-y divide-line">
            <Toggle
              checked={draft.chatReplies}
              onChange={(v) => set("chatReplies", v)}
              label="Chat replies"
              description="Allow answers to be typed into the Meet chat from your account (automatically with Auto, after your approval with Suggest)."
            />
            <Toggle
              checked={draft.voiceReplies}
              onChange={(v) => set("voiceReplies", v)}
              label="Voice replies"
              description="Lumi speaks its answers. They play on your speakers; others hear them only with the experimental option below."
            />
          </div>
          <div className="grid max-w-[420px] grid-cols-2 gap-3">
            <Field label="Spoken language" hint="Empty: detect automatically.">
              <input className={inputCls} value={draft.spokenLanguage} onChange={(e) => set("spokenLanguage", e.target.value)} placeholder="auto" maxLength={20} />
            </Field>
            <Field label="Translate to" hint="Empty: no translation.">
              <input className={inputCls} value={draft.translateTo} onChange={(e) => set("translateTo", e.target.value)} placeholder="off" maxLength={20} />
            </Field>
          </div>
        </Section>

        <Section icon={<Mic {...ICON} />} title="Audio" description="Tab capture records what the meeting plays in this tab: other participants, not you.">
          <Toggle
            checked={draft.includeMic}
            onChange={(v) => set("includeMic", v)}
            label="Include my microphone"
            description="Mix your own microphone into the transcription so your words are captured too."
          />
          {draft.includeMic && (
            <div className="mb-2 flex items-center justify-between gap-3 rounded-md border border-line bg-surface-1 px-3 py-2">
              <span className="flex items-center gap-2 text-[12px]">
                <Dot tone={mic === "granted" ? "ok" : mic === "denied" ? "bad" : "warn"} />
                {mic === "granted" ? "Microphone access granted" : mic === "denied" ? "Microphone access blocked" : "Microphone access not granted yet"}
              </span>
              {mic !== "granted" && (
                <Button size="sm" onClick={grantMic}>
                  Grant access
                </Button>
              )}
            </div>
          )}
          {micError && <div className="mb-2 text-[11.5px] text-bad">{micError}</div>}
        </Section>

        <Section icon={<FlaskConical {...ICON} />} title="Experimental" description="Off by default. Read the warning before enabling.">
          <Toggle
            tone="warn"
            checked={draft.speakIntoCall}
            onChange={(v) => set("speakIntoCall", v)}
            label="Speak into the call"
            description="Mix the assistant's voice into your outgoing microphone so everyone in the meeting hears it."
          />
          {draft.speakIntoCall && (
            <Banner tone="warn" title="Others will hear the assistant through your microphone">
              Enable this before joining a meeting, then reload the Meet tab: Meet picks up the microphone when the call starts. It needs Voice replies,
              changes how Meet receives your microphone while active, and may break if Google changes Meet. When this is off nothing is altered.
            </Banner>
          )}
        </Section>

        <Section icon={<Sun {...ICON} />} title="Appearance">
          <div className="max-w-[300px]">
            <Segmented<ThemePref>
              label="Theme"
              value={draft.theme}
              onChange={(v) => set("theme", v)}
              options={[
                { value: "system", label: "System" },
                { value: "dark", label: "Dark" },
                { value: "light", label: "Light" },
              ]}
            />
          </div>
        </Section>

        <Section icon={<Shield {...ICON} />} title="Privacy">
          <ul className="space-y-1.5 text-[12.5px] leading-[1.55] text-muted">
            <li>Audio and chat go only to Lumi on this computer (or your team's Lumi). No analytics, nothing sent anywhere else.</li>
            <li>Capture starts only after you confirm that participants were told (Start, or Join when Lumi asks). With “join” settings it starts by itself only in a meeting you already confirmed in this browser session.</li>
            <li>In this browser, Lumi listens inside your own meeting tab. Pictures of the screen are taken only when you or Lumi ask, and are not kept.</li>
            <li>Follow your organisation's rules and local law on recording and transcription.</li>
          </ul>
        </Section>
      </div>

      {(dirty || saved || saveError) && (
      <div className="mm-fade-in fixed inset-x-0 bottom-0 border-t border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-[820px] items-center justify-between gap-4 px-8 py-3">
          <div className="text-[12.5px]">
            {saveError ? (
              <span className="flex items-center gap-1.5 text-bad">
                <TriangleAlert size={14} strokeWidth={1.75} /> {saveError}
              </span>
            ) : dirty ? (
              <span className="text-muted">Unsaved changes</span>
            ) : (
              <span className="flex items-center gap-1.5 text-ok">
                <Check size={14} strokeWidth={2} /> Saved
              </span>
            )}
          </div>
          <div className="flex gap-2">
            {dirty && (
              <Button variant="ghost" onClick={() => setDraft(stored)}>
                Discard
              </Button>
            )}
            <Button variant="primary" onClick={save} disabled={!dirty || saving}>
              {saving && <Spinner size={12} />}
              Save changes
            </Button>
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
