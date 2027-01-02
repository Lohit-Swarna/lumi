import { AlertTriangle, AudioLines, Bot, Brain, CalendarDays, Check, CircleUserRound, Copy, DoorOpen, Download, Eye, EyeOff, Globe, History, Languages, Puzzle, Share2, ShieldCheck, Smartphone, Trash2, UserRoundX, Video, Wrench } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ErrorState } from "../components/ErrorState";
import { MeetingSelect } from "../components/MeetingSelect";
import { Page, PageHeader } from "../components/PageHeader";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Field, Input } from "../components/ui/input";
import { Segmented } from "../components/ui/segmented";
import { Select } from "../components/ui/select";
import { Skeleton } from "../components/ui/skeleton";
import { SwitchRow } from "../components/ui/switch";
import { toast } from "../components/ui/toast";
import { useApi } from "../hooks/useApi";
import { useMeetings } from "../hooks/useMeetings";
import { api, getToken, isDemo } from "../lib/api";
import { DEFAULT_SETTINGS, withDefaults } from "../lib/defaults";
import { useEvents } from "../lib/events";
import { bytes, LANGUAGES, SPOKEN_LANGUAGES } from "../lib/format";
import { diff, isEmptyPatch, setPath } from "../lib/settings";
import type { ModelPull, ResponsePolicy, Settings } from "../lib/types";
import { cn, copyText } from "../lib/utils";
import { AccountSummary, CallSettings, MemorySettings } from "./settings/Account";
import { CalendarSettings } from "./settings/Calendar";
import { GuestsSettings } from "./settings/Guests";
import { JoiningSettings } from "./settings/Joining";
import { SharingSettings } from "./settings/Sharing";
import { PhoneSettings } from "./settings/Phone";
import { ToolsSettings } from "./settings/Tools";

const SECTIONS = [
  { id: "account", label: "Account", icon: CircleUserRound, group: "General" },
  { id: "joining", label: "Joining", icon: DoorOpen, group: "General" },
  { id: "calls", label: "In calls", icon: Video, group: "General" },
  { id: "calendar", label: "Upcoming meetings", icon: CalendarDays, group: "General" },
  { id: "assistant", label: "Assistant", icon: Bot, group: "General" },
  { id: "tools", label: "Tools", icon: Wrench, group: "General" },
  { id: "guests", label: "Guests", icon: UserRoundX, group: "General" },
  { id: "memory", label: "Memory", icon: History, group: "General" },
  { id: "language", label: "Language & translation", icon: Languages, group: "General" },
  { id: "sharing", label: "Sharing", icon: Share2, group: "General" },
  { id: "privacy", label: "Privacy & data", icon: ShieldCheck, group: "General" },
  { id: "extension", label: "Chrome extension", icon: Puzzle, group: "General" },
  { id: "phone", label: "Phone", icon: Smartphone, group: "General" },
  { id: "models", label: "Models", icon: Brain, group: "Advanced" },
  { id: "audio", label: "Audio", icon: AudioLines, group: "Advanced" },
  { id: "search", label: "Web search", icon: Globe, group: "Advanced" },
] as const;

function Section({ id, title, description, children, badge }: { id: string; title: string; description: string; children: ReactNode; badge?: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6">
      <Card>
        <div className="border-b border-line px-5 py-4">
          <h2 className="flex items-center gap-2 text-[14px] font-medium">{title}{badge}</h2>
          <p className="mt-0.5 text-[12.5px] text-muted">{description}</p>
        </div>
        <div className="space-y-5 px-5 py-5">{children}</div>
      </Card>
    </section>
  );
}

const POLICIES: { value: ResponsePolicy; title: string; body: string }[] = [
  { value: "auto", title: "Answer automatically", body: "Replies in the meeting as soon as someone asks it a question." },
  { value: "suggest", title: "Suggest for approval", body: "Drafts an answer here; it is posted only after you approve it." },
  { value: "silent", title: "Never interrupt", body: "Only transcribes. Answers questions you ask from the dashboard or extension." },
];

function PolicyPicker({ value, onChange, disabled }: { value: ResponsePolicy; onChange: (v: ResponsePolicy) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Response policy" className="grid gap-2 sm:grid-cols-3">
      {POLICIES.map((p) => {
        const on = p.value === value;
        return (
          <button key={p.value} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => onChange(p.value)}
            className={cn("rounded-sm border p-3 text-left transition-colors disabled:opacity-60", on ? "border-violet/60 bg-violet-soft" : "border-line bg-surface-2 hover:border-line-strong")}>
            <span className="flex items-center gap-2 text-[13px] font-medium">
              <span className={cn("flex size-3.5 items-center justify-center rounded-full border", on ? "border-violet bg-violet" : "border-line-strong")}>{on && <span className="size-1.5 rounded-full bg-bg" />}</span>
              {p.title}
            </span>
            <span className="mt-1 block text-[12px] leading-relaxed text-muted">{p.body}</span>
          </button>
        );
      })}
    </div>
  );
}

function Slider({ id, value, min, max, step, onChange, format, disabled }: { id: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string; disabled?: boolean }) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="flex items-center gap-4">
      <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))}
        className="h-1 flex-1 cursor-pointer appearance-none rounded-full accent-[var(--mm-violet-strong)] disabled:opacity-50"
        style={{ background: `linear-gradient(to right, var(--mm-violet-strong) ${pct}%, var(--mm-surface-3) ${pct}%)` }} />
      <span className="w-20 text-right font-mono text-[12px] tabular-nums text-fg">{format(value)}</span>
    </div>
  );
}

function CopyField({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [shown, setShown] = useState(!secret);
  const [copied, setCopied] = useState(false);
  return (
    <Field label={label}>
      {(id) => (
        <div className="flex gap-2">
          <Input id={id} readOnly value={shown ? value : "•".repeat(Math.min(32, value.length))} className="font-mono text-[12px]" />
          {secret && <Button variant="outline" size="icon" aria-label={shown ? "Hide" : "Show"} onClick={() => setShown(!shown)}>{shown ? <EyeOff /> : <Eye />}</Button>}
          <Button variant="outline" size="icon" aria-label={`Copy ${label}`} onClick={async () => { if (await copyText(value)) { setCopied(true); setTimeout(() => setCopied(false), 1500); } }}>{copied ? <Check className="text-ok" /> : <Copy />}</Button>
        </div>
      )}
    </Field>
  );
}

function ModelPuller({ onDone, disabled }: { onDone: () => void; disabled?: boolean }) {
  const [name, setName] = useState("");
  const [pull, setPull] = useState<ModelPull | null>(null);
  const [busy, setBusy] = useState(false);
  useEvents("*", (e) => {
    if (e.type !== "model_pull") return;
    setPull(e.data);
    if (e.data.status === "success") {
      toast.success("Model ready", e.data.name);
      setBusy(false);
      onDone();
    } else if (/error|fail/i.test(e.data.status)) {
      toast.error("Model download failed", e.data.status);
      setBusy(false);
    }
  });
  async function start() {
    if (!name.trim()) return;
    setBusy(true);
    setPull({ name: name.trim(), status: "starting", completed: 0, total: 0 });
    try {
      await api.pullModel(name.trim());
    } catch (e) {
      setBusy(false);
      setPull(null);
      toast.error("Couldn't start the download", e);
    }
  }
  const pct = pull && pull.total ? Math.round((pull.completed / pull.total) * 100) : 0;
  return (
    <div className="rounded-sm border border-line bg-surface-2/60 p-3">
      <div className="flex gap-2">
        <Input aria-label="Model to pull" placeholder="Pull a model, e.g. qwen3:8b" value={name} onChange={(e) => setName(e.target.value)} disabled={disabled || busy}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void start(); } }} className="flex-1" />
        <Button variant="outline" icon={<Download />} loading={busy} disabled={disabled || !name.trim()} onClick={start}>Pull model</Button>
      </div>
      {pull && (
        <div className="mt-3" aria-live="polite">
          <div className="mb-1.5 flex items-center justify-between text-[12px]">
            <span className="truncate text-muted"><span className="font-mono text-fg">{pull.name}</span> · {pull.status}</span>
            <span className="tabular-nums text-muted">{pull.total ? `${bytes(pull.completed)} / ${bytes(pull.total)} · ${pct}%` : ""}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className={cn("h-full rounded-full transition-[width] duration-300", pull.status === "success" ? "bg-ok" : "bg-violet")} style={{ width: `${pull.status === "success" ? 100 : pct}%` }} />
          </div>
        </div>
      )}
    </div>
  );
}

export default function SettingsPage() {
  const settings = useApi(() => api.settings());
  const models = useApi(() => api.models());
  const { meetings } = useMeetings();
  const [draft, setDraft] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const [memMeeting, setMemMeeting] = useState("");
  const [memOpen, setMemOpen] = useState(false);
  const [wipeOpen, setWipeOpen] = useState(false);
  const [active, setActive] = useState<string>(() => (typeof location !== "undefined" && location.hash.slice(1)) || "account");
  const [pausing, setPausing] = useState(false);

  const readOnly = settings.unsupported;
  // Older servers have no `companion` block: fill in the documented defaults so the form is complete.
  const saved: Settings | undefined = useMemo(() => (readOnly ? DEFAULT_SETTINGS : settings.data ? withDefaults(settings.data) : undefined), [readOnly, settings.data]);
  const companionMissing = !readOnly && !!settings.data && !("companion" in settings.data);
  useEffect(() => {
    if (saved && !draft) setDraft(structuredClone(saved));
  }, [saved, draft]);

  const patch = useMemo(() => (saved && draft ? diff(saved, draft) : {}), [saved, draft]);
  const dirty = !isEmptyPatch(patch);
  const set = (path: string, value: unknown) => setDraft((d) => (d ? setPath(d, path, value) : d));

  // Deep links such as /settings#joining: scroll there once the form has rendered.
  useEffect(() => {
    if (!draft) return;
    const id = location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft !== null]);

  /** Pause / resume is saved immediately (it is an action, not a preference). */
  async function pause(until: string | null) {
    setPausing(true);
    try {
      const next = withDefaults(await api.saveSettings({ companion: { snooze_until: until } }));
      settings.setData(next);
      setDraft((d) => (d ? setPath(d, "companion.snooze_until", next.companion.snooze_until) : d));
      toast.success(until ? "Lumi is paused" : "Lumi is back", until ? "It won't join any call until then." : "It will notice your next meeting.");
    } catch (e) {
      toast.error(until ? "Couldn't pause Lumi" : "Couldn't resume Lumi", e);
    } finally {
      setPausing(false);
    }
  }

  // Highlight the section in view in the sub-navigation.
  useEffect(() => {
    const root = document.getElementById("main");
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter((x): x is HTMLElement => !!x);
    if (!els.length) return;
    const io = new IntersectionObserver((entries) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) setActive(vis.target.id);
    }, { root, rootMargin: "0px 0px -65% 0px" });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [draft !== null]);

  async function save() {
    if (!dirty) return;
    setSaving(true);
    try {
      const next = withDefaults(await api.saveSettings(patch));
      settings.setData(next);
      setDraft(structuredClone(next));
      toast.success("Settings saved", "New meetings use them right away.");
    } catch (e) {
      toast.error("Couldn't save settings", e);
    } finally {
      setSaving(false);
    }
  }

  const llmOptions = useMemo(() => {
    const names = new Set((models.data?.llm.available ?? []).filter((m) => !/embed/i.test(m.name)).map((m) => m.name));
    if (draft?.models.llm_model) names.add(draft.models.llm_model);
    const info = new Map((models.data?.llm.available ?? []).map((m) => [m.name, m]));
    return [...names].map((n) => ({ value: n, label: n, hint: info.get(n) ? bytes(info.get(n)!.size) : "not installed" }));
  }, [models.data, draft?.models.llm_model]);
  const withCurrent = (list: string[] | undefined, cur: string | undefined) => [...new Set([...(list ?? []), ...(cur ? [cur] : [])])].map((v) => ({ value: v, label: v }));

  if (settings.error && !readOnly)
    return <Page><PageHeader title="Settings" /><Card><ErrorState error={settings.error} onRetry={settings.reload} title="Couldn't load settings" /></Card></Page>;

  const d = draft;
  const backendUrl = typeof window !== "undefined" ? window.location.origin : "";
  const docsUrl = import.meta.env.VITE_DOCS_URL as string | undefined;
  const lang = LANGUAGES.map(([value, label]) => ({ value, label }));
  const spoken = SPOKEN_LANGUAGES.map(([value, label]) => ({ value, label }));

  return (
    <Page>
      <PageHeader title="Settings" description="Defaults for new meetings. Changes apply to meetings that start after you save." />
      {readOnly && (
        <div className="mb-6 flex items-start gap-3 rounded-md border border-warn/30 bg-[color-mix(in_oklab,var(--mm-amber)_6%,transparent)] px-4 py-3 text-[12.5px]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" />
          <div><div className="font-medium text-fg">Read-only: this server has no settings API yet</div><div className="mt-0.5 text-muted">Showing the documented defaults. Update the backend to change settings here, or set the matching <code>MA_*</code> environment variables.</div></div>
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-[200px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="hidden lg:block">
          <ul className="sticky top-6 space-y-px">
            {SECTIONS.map(({ id, label, icon: Icon, group }, i) => (
              <li key={id}>
                {(i === 0 || SECTIONS[i - 1].group !== group) && <div className={cn("px-2 pb-1 text-[11px] font-medium text-faint", i > 0 && "pt-4")}>{group}</div>}
                <a href={`#${id}`} onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }); setActive(id); }}
                  className={cn("flex h-8 items-center gap-2.5 rounded-sm px-2 text-[13px] transition-colors", active === id ? "bg-active text-fg" : "text-muted hover:bg-hover hover:text-fg")}>
                  <Icon className={cn("size-4", active === id ? "text-violet" : "text-faint")} />{label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        {!d ? (
          <div className="space-y-6">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-56" />)}</div>
        ) : (
          <div className="min-w-0 space-y-6 pb-20">
            <Section id="account" title="Account" description="Who is signed in to Lumi on this computer.">
              <AccountSummary />
            </Section>

            <Section id="joining" title="Joining" description="When Lumi notices a call starting, this decides what it does.">
              {companionMissing && (
                <div className="flex items-start gap-2 rounded-sm border border-warn/30 bg-[color-mix(in_oklab,var(--mm-amber)_6%,transparent)] px-3 py-2 text-[12px] text-muted">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" />This server doesn't know about joining settings yet. Showing the defaults; update the server to change them.
                </div>
              )}
              <JoiningSettings c={d.companion} botName={d.assistant.bot_name} set={set} onPause={pause} pausing={pausing} disabled={readOnly || companionMissing} />
            </Section>

            <Section id="calls" title="In calls" description="When Lumi joins as its own participant: how long it waits to be let in, and when it leaves.">
              <CallSettings bot={d.bot} set={set} disabled={readOnly} />
            </Section>

            <Section id="calendar" title="Upcoming meetings" description="Pick what Lumi does for each meeting on your calendars. Saved right away.">
              <CalendarSettings staysOut={d.guests.mode === "stay_out"} />
            </Section>

            <Section id="assistant" title="Assistant" description="How Lumi introduces itself in a meeting and when it speaks up.">
              <Field label="Name" hint={<>People call it by name: “Hey {d.assistant.bot_name || "Lumi"}” or <code>@{d.assistant.bot_name || "Lumi"}</code> in chat. It always says it is an AI assistant.</>}>
                {(id) => <Input id={id} className="max-w-xs" value={d.assistant.bot_name} maxLength={60} disabled={readOnly} onChange={(e) => set("assistant.bot_name", e.target.value)} />}
              </Field>
              <div className="space-y-1.5">
                <div className="text-[12.5px] font-medium">Response policy</div>
                <PolicyPicker value={d.assistant.response_policy} onChange={(v) => set("assistant.response_policy", v)} disabled={readOnly} />
              </div>
              <div className="divide-y divide-line rounded-sm border border-line px-3">
                <div className="py-2"><SwitchRow label="Chat replies" hint="Answers are written in the meeting chat, with clickable sources." checked={d.assistant.chat_replies} onCheckedChange={(v) => set("assistant.chat_replies", v)} disabled={readOnly} /></div>
                <div className="py-2"><SwitchRow label="Also speak answers out loud" hint="Off by default. When on, Lumi also says its answers in the call with its voice." checked={d.assistant.voice_replies} onCheckedChange={(v) => set("assistant.voice_replies", v)} disabled={readOnly} /></div>
              </div>
            </Section>

            <Section id="tools" title="Tools" description="Lumi asks before it uses a tool. Decide when it may search the web.">
              <ToolsSettings tools={d.tools} set={set} disabled={readOnly} />
            </Section>

            <Section id="guests" title="Guests" description="People from outside your team. By default Lumi only takes notes when they're in a call.">
              <GuestsSettings guests={d.guests} set={set} disabled={readOnly} />
            </Section>

            <Section id="memory" title="Memory" description="What Lumi brings into a meeting from earlier ones.">
              <MemorySettings on={d.memory.cross_meeting} set={set} disabled={readOnly} />
            </Section>

            <Section id="models" title="Models" badge={<Badge>Advanced</Badge>} description="Everything runs locally. Larger models answer better but need more memory.">
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Language model" hint={models.unsupported ? "Model list needs a newer server; type a model name." : "Served by Ollama."}>
                  {(id) => models.unsupported ? <Input id={id} value={d.models.llm_model} disabled={readOnly} onChange={(e) => set("models.llm_model", e.target.value)} />
                    : <Select id={id} value={d.models.llm_model} onValueChange={(v) => set("models.llm_model", v)} options={llmOptions} disabled={readOnly || !models.data} />}
                </Field>
                <Field label="Embedding model" hint="Used for semantic memory across meetings.">
                  {(id) => <Input id={id} value={d.models.embedding_model} disabled={readOnly} onChange={(e) => set("models.embedding_model", e.target.value)} />}
                </Field>
              </div>
              <ModelPuller disabled={readOnly || models.unsupported} onDone={() => void models.reload()} />
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Whisper model" hint="small is a good CPU default; large-v3-turbo shines on a GPU.">
                  {(id) => <Select id={id} value={d.models.whisper_model} onValueChange={(v) => set("models.whisper_model", v)} options={withCurrent(models.data?.whisper.options ?? ["tiny", "base", "small", "medium", "large-v3", "large-v3-turbo"], d.models.whisper_model)} disabled={readOnly} />}
                </Field>
                <div className="space-y-1.5">
                  <div className="text-[12.5px] font-medium">Whisper device</div>
                  <Segmented aria-label="Whisper device" value={d.models.whisper_device} onChange={(v) => !readOnly && set("models.whisper_device", v)} options={[{ value: "auto", label: "Auto" }, { value: "cpu", label: "CPU" }, { value: "cuda", label: "GPU (CUDA)" }]} />
                  <p className="text-[12px] text-muted">Auto uses a GPU when one is available.</p>
                </div>
                <Field label="Voice engine">
                  {(id) => <Select id={id} value={d.models.tts_backend} onValueChange={(v) => set("models.tts_backend", v)} options={withCurrent(["piper", "espeak"], d.models.tts_backend)} disabled={readOnly} />}
                </Field>
                <Field label="Voice" hint="Piper voices live in ./models/piper. Check each voice's licence.">
                  {(id) => <Select id={id} value={d.models.piper_voice} onValueChange={(v) => set("models.piper_voice", v)} options={withCurrent(models.data?.tts.voices, d.models.piper_voice)} disabled={readOnly || d.models.tts_backend !== "piper"} />}
                </Field>
              </div>
            </Section>

            <Section id="audio" title="Audio" badge={<Badge>Advanced</Badge>} description="Voice activity detection decides when someone is speaking and when a phrase ends.">
              <div className="space-y-1.5">
                <div className="text-[12.5px] font-medium">Detection engine</div>
                <Segmented aria-label="VAD engine" value={d.audio.vad_engine} onChange={(v) => !readOnly && set("audio.vad_engine", v)} options={[{ value: "silero", label: "Silero (neural)" }, { value: "energy", label: "Energy (simple)" }]} />
                <p className="text-[12px] leading-relaxed text-muted">
                  {d.audio.vad_engine === "silero" ? "A small neural network that ignores keyboard noise, music and breathing. Recommended." : "Treats anything louder than the threshold as speech. Lightest on CPU, but noise can trigger it."}
                </p>
              </div>
              <Field label="Speech threshold" hint="Lower values pick up quieter voices; raise it in noisy rooms if background sound is transcribed.">
                {(id) => <Slider id={id} value={d.audio.vad_threshold_db} min={-70} max={-20} step={1} onChange={(v) => set("audio.vad_threshold_db", v)} format={(v) => `${v} dB`} disabled={readOnly} />}
              </Field>
              <Field label="Silence before a phrase ends" hint="Shorter feels snappier but can split sentences at natural pauses; 600 to 900 ms suits most meetings.">
                {(id) => <Slider id={id} value={d.audio.vad_silence_ms} min={200} max={2000} step={50} onChange={(v) => set("audio.vad_silence_ms", v)} format={(v) => `${v} ms`} disabled={readOnly} />}
              </Field>
            </Section>

            <Section id="language" title="Language & translation" description="What people speak, and what Lumi translates into.">
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Spoken language" hint="Auto-detect works for most meetings; fixing it improves accuracy. For meetings that mix Hindi and English, pick Hindi + English.">
                  {(id) => <Select id={id} value={d.language.spoken_language} onValueChange={(v) => set("language.spoken_language", v)} options={spoken} disabled={readOnly} />}
                </Field>
                <Field label="Translate transcript to" hint="Every line is translated as it arrives.">
                  {(id) => <Select id={id} value={d.language.translate_to} onValueChange={(v) => set("language.translate_to", v)} options={[{ value: "", label: "Off" }, ...lang.slice(1)]} disabled={readOnly} />}
                </Field>
                <Field label="Summary language" hint="Minutes are written in this language.">
                  {(id) => <Select id={id} value={d.language.summary_language} onValueChange={(v) => set("language.summary_language", v)} options={[{ value: "", label: "Same as the meeting" }, ...lang.slice(1)]} disabled={readOnly} />}
                </Field>
              </div>
              <SwitchRow label="Post translations in the meeting chat" hint="Useful for multilingual calls. Needs a translation language." checked={d.language.post_translations} onCheckedChange={(v) => set("language.post_translations", v)} disabled={readOnly || !d.language.translate_to} />
            </Section>

            <Section id="search" title="Web search" badge={<Badge>Advanced</Badge>} description="How Lumi looks things up while it answers.">
              <div className="grid gap-5 sm:grid-cols-3">
                <Field label="Results per search">{(id) => <Input id={id} type="number" min={1} max={20} value={d.search.results} disabled={readOnly} onChange={(e) => set("search.results", Number(e.target.value))} />}</Field>
                <Field label="Pages to read">{(id) => <Input id={id} type="number" min={0} max={10} value={d.search.pages_to_read} disabled={readOnly} onChange={(e) => set("search.pages_to_read", Number(e.target.value))} />}</Field>
                <Field label="Cache for (seconds)">{(id) => <Input id={id} type="number" min={0} step={60} value={d.search.cache_ttl_s} disabled={readOnly} onChange={(e) => set("search.cache_ttl_s", Number(e.target.value))} />}</Field>
              </div>
              <div className="space-y-1.5">
                <div className="text-[12.5px] font-medium">Safe search</div>
                <Segmented aria-label="Safe search" value={String(d.search.safe_search)} onChange={(v) => !readOnly && set("search.safe_search", Number(v))} options={[{ value: "0", label: "Off" }, { value: "1", label: "Moderate" }, { value: "2", label: "Strict" }]} />
              </div>
            </Section>

            <Section id="sharing" title="Sharing" description="Send a meeting's notes to Slack or Notion, or its action items to a task tool. Only when you choose.">
              <SharingSettings disabled={readOnly} />
            </Section>

            <Section id="privacy" title="Privacy & data" description="Everything stays on your computer or your own server. Decide how long it is kept.">
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Keep meetings for" hint={d.privacy.retention_days === 0 ? "Meetings are kept until you delete them." : `Meetings older than ${d.privacy.retention_days} days are deleted automatically, with their memory.`}>
                  {(id) => (
                    <div className="flex items-center gap-2">
                      <Input id={id} type="number" min={0} className="w-24" value={d.privacy.retention_days} disabled={readOnly} onChange={(e) => set("privacy.retention_days", Math.max(0, Number(e.target.value)))} />
                      <span className="text-[12.5px] text-muted">days</span>
                      <Segmented size="sm" aria-label="Retention presets" value={String(d.privacy.retention_days)} onChange={(v) => !readOnly && set("privacy.retention_days", Number(v))} options={[{ value: "0", label: "Forever" }, { value: "30", label: "30" }, { value: "90", label: "90" }, { value: "365", label: "365" }]} />
                    </div>
                  )}
                </Field>
              </div>
              <SwitchRow label="Require consent" hint="Post a notice in the meeting chat before transcription starts, so everyone knows Lumi is listening." checked={d.privacy.require_consent} onCheckedChange={(v) => set("privacy.require_consent", v)} disabled={readOnly} />
              {d.privacy.crash_reports !== undefined && (
                <SwitchRow label="Crash reports" hint="After a crash, show me a short report I can choose to post for the developer. It never includes anything from your meetings, and nothing is sent unless you post it. Off keeps no reports." checked={d.privacy.crash_reports === "on"} onCheckedChange={(v) => set("privacy.crash_reports", v ? "on" : "off")} disabled={readOnly} />
              )}

              <div className="rounded-sm border border-line p-4">
                <div className="text-[13px] font-medium">Delete a meeting's memory</div>
                <p className="mt-0.5 text-[12px] text-muted">Removes the notes and semantic memory Lumi built for one meeting. The transcript is kept.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {meetings && <MeetingSelect className="w-72" meetings={meetings} value={memMeeting} onChange={setMemMeeting} />}
                  <Button variant="outline" icon={<Trash2 />} disabled={!memMeeting} onClick={() => setMemOpen(true)}>Delete memory</Button>
                </div>
              </div>

              <div className="rounded-sm border border-bad/30 bg-[color-mix(in_oklab,var(--mm-red)_5%,transparent)] p-4">
                <div className="flex items-center gap-2 text-[13px] font-medium text-bad"><AlertTriangle className="size-4" />Delete all data</div>
                <p className="mt-0.5 text-[12px] text-muted">Every meeting, transcript, answer, summary, search and memory on this server. Settings are kept. This cannot be undone.</p>
                <Button className="mt-3" variant="danger" icon={<Trash2 />} onClick={() => setWipeOpen(true)}>Delete everything</Button>
              </div>
            </Section>

            <Section id="extension" title="Chrome extension" description="Use Lumi inside your own Google Meet tab: nobody new joins the call, and it works when guests are blocked.">
              <ol className="space-y-3 text-[13px]">
                {[
                  <>Install the Lumi extension{docsUrl ? <> (<a className="text-violet hover:underline" href={docsUrl} target="_blank" rel="noreferrer noopener">install guide</a>)</> : null}.</>,
                  <>Keep the Lumi app open on this computer. The extension finds it by itself: there is nothing to type.</>,
                  <>Join a Meet call. Lumi asks “Can I join in?” (or follows your Joining settings); you can also press <span className="font-medium">Start transcription</span> in the extension. The session shows up here as a live meeting.</>,
                ].map((step, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-line-strong text-[11px] tabular-nums text-muted">{i + 1}</span>
                    <span className="leading-relaxed">{step}</span>
                  </li>
                ))}
              </ol>
              <div className="text-[12.5px] font-medium">For IT teams</div>
              <p className="-mt-3 text-[12px] text-muted">Only for a shared Lumi run by your IT team: paste these into the extension's options under “For IT teams”.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <CopyField label="Team address" value={backendUrl} />
                {getToken() ? <CopyField label="Access code" value={getToken()} secret /> : (
                  <div className="space-y-1.5">
                    <div className="text-[12.5px] font-medium">Access code</div>
                    <p className="text-[12px] leading-relaxed text-muted">{isDemo() ? "Demo mode: no token needed." : "This server does not require a token. Anyone who can reach it can use it, so keep it on a private network."}</p>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 text-[12px] text-muted"><Badge tone="blue"><Puzzle />Extension sessions</Badge>default to “Suggest for approval” and never speak unless you approve with voice.</div>
            </Section>

            <Section id="phone" title="Phone" description="Read past meetings on your phone. Notetaking stays on this computer.">
              <PhoneSettings />
            </Section>
          </div>
        )}
      </div>

      <AnimatePresence>
        {dirty && (
          <motion.div initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 16, opacity: 0 }} transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-md border border-line-strong bg-surface-2 py-2 pl-4 pr-2 shadow-elevated md:left-[calc(50%+28px)] lg:left-[calc(50%+120px)]" role="status">
            <span className="text-[12.5px] text-fg">Unsaved changes</span>
            <span className="text-[12px] text-muted">{Object.keys(patch).length} section{Object.keys(patch).length === 1 ? "" : "s"}</span>
            <Button variant="ghost" size="sm" onClick={() => saved && setDraft(structuredClone(saved))}>Discard</Button>
            <Button variant="primary" size="sm" loading={saving} onClick={save}>Save changes</Button>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={memOpen}
        onOpenChange={setMemOpen}
        danger
        title="Delete this meeting's memory?"
        description="The notes and semantic memory for this meeting are removed. The transcript and summary stay."
        confirmLabel="Delete memory"
        onConfirm={async () => {
          try {
            await api.deleteMemory(memMeeting);
            toast.success("Memory deleted");
          } catch (e) {
            toast.error("Couldn't delete the memory", e);
            throw e;
          }
        }}
      />
      <ConfirmDialog
        open={wipeOpen}
        onOpenChange={setWipeOpen}
        danger
        title="Delete all data?"
        description="Every meeting, transcript, answer, summary, search and memory on this server will be permanently deleted."
        confirmLabel="Delete everything"
        typeToConfirm="delete all data"
        onConfirm={async () => {
          try {
            const r = await api.deleteAllData();
            toast.success("All data deleted", `${r.deleted_meetings} meetings removed`);
            setTimeout(() => location.assign("/"), 800);
          } catch (e) {
            toast.error("Couldn't delete the data", e);
            throw e;
          }
        }}
      />
    </Page>
  );
}
