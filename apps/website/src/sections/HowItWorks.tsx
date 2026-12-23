import { AlertTriangle, ArrowRight, Bot, Check, Puzzle } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { LIMITATIONS_URL } from "../config";
import { cn } from "../lib/cn";

const FLOW = [
  { k: "Audio", d: "16 kHz from the call", tech: "WebRTC tap" },
  { k: "Voice activity", d: "cuts utterances", tech: "Silero VAD" },
  { k: "Transcription", d: "speech to text", tech: "faster-whisper" },
  { k: "Intent", d: "addressed? search?", tech: "wake word + LLM" },
  { k: "Research", d: "only when needed", tech: "SearXNG" },
  { k: "Grounded answer", d: "with [n] sources", tech: "Qwen3 on Ollama" },
  { k: "Voice or chat", d: "spoken and posted", tech: "Piper" },
];

const MODES = [
  {
    icon: Puzzle,
    title: "Chrome extension in your own Meet tab",
    badge: <Badge tone="ok">Recommended</Badge>,
    body: "You join the call as yourself. The extension streams the tab's audio to your MeetMind server and shows answers in a side panel. By default it suggests answers for you to post, so nothing is said on your behalf without a click.",
    points: ["No extra participant, no admission step", "Works with the meetings you can already join", "Audio goes only to the server you configure"],
    caveats: [] as string[],
  },
  {
    icon: Bot,
    title: "Independent AI participant",
    badge: <Badge tone="warn">Experimental</Badge>,
    body: "Paste a meeting link and Nova joins in its own Chromium browser, driven by Playwright, with its own name and camera tile. It can speak answers into the call and post them in the chat.",
    points: ["Joins, listens and leaves on its own", "Speaks through a synthetic microphone"],
    caveats: [
      "Depends on browser automation of the Meet and Teams web apps; UI changes can break it.",
      "A host must admit it. It never bypasses waiting rooms or admission.",
      "Automated access may conflict with a platform's terms or an admin's policy.",
    ],
  },
];

export function HowItWorks() {
  return (
    <Section id="how-it-works" className="border-t border-line">
      <SectionHeader id="how-it-works" eyebrow="How it works" title="From a spoken question to a cited answer, in seconds.">
        Each step is a small, replaceable component running on your server. Most utterances stop after transcription;
        the rest of the pipeline only runs when someone addresses Nova.
      </SectionHeader>

      <Reveal className="mt-14">
        <ol className="relative grid gap-3 sm:grid-cols-2 lg:grid-cols-7 lg:gap-0">
          {FLOW.map((s, i) => (
            <li key={s.k} className="relative flex">
              <div
                className={cn(
                  "flex flex-1 items-center gap-4 rounded-md border border-line bg-surface-1 px-4 py-3.5 lg:flex-col lg:items-start lg:gap-0 lg:p-4",
                  i < FLOW.length - 1 && "lg:mr-5",
                )}
              >
                <span className="font-mono text-[11px] text-faint lg:mb-2">{String(i + 1).padStart(2, "0")}</span>
                <div className="min-w-0">
                  <div className="text-[14px] font-semibold tracking-[-0.01em] text-fg">{s.k}</div>
                  <div className="mt-0.5 text-[12.5px] text-muted lg:mt-1">{s.d}</div>
                </div>
                <div className="ml-auto shrink-0 text-right font-mono text-[11px] text-violet lg:ml-0 lg:mt-auto lg:pt-3 lg:text-left">{s.tech}</div>
              </div>
              {i < FLOW.length - 1 && (
                <ArrowRight
                  aria-hidden
                  size={14}
                  strokeWidth={1.75}
                  className="absolute right-0.5 top-1/2 hidden -translate-y-1/2 text-faint lg:block"
                />
              )}
            </li>
          ))}
        </ol>
      </Reveal>

      <div className="mt-20 grid gap-4 lg:grid-cols-2">
        {MODES.map((m, i) => {
          const Icon = m.icon;
          return (
            <Reveal key={m.title} delay={i * 0.08} className="card flex flex-col p-7 sm:p-8">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-line bg-surface-2 text-fg">
                  <Icon size={17} strokeWidth={1.75} />
                </span>
                {m.badge}
              </div>
              <h3 className="mt-6 text-[20px] font-semibold tracking-[-0.02em] text-fg">{m.title}</h3>
              <p className="mt-3 text-[15px] leading-relaxed text-muted text-pretty">{m.body}</p>
              <ul className="mt-6 space-y-2.5">
                {m.points.map((p) => (
                  <li key={p} className="flex gap-2.5 text-[14px] text-fg">
                    <Check size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-ok" />
                    {p}
                  </li>
                ))}
                {m.caveats.map((p) => (
                  <li key={p} className="flex gap-2.5 text-[14px] text-muted">
                    <AlertTriangle size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-warn" />
                    {p}
                  </li>
                ))}
              </ul>
              {m.caveats.length > 0 && (
                <a
                  href={LIMITATIONS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-6 inline-flex w-fit items-center gap-1.5 text-[13.5px] text-muted underline-offset-4 hover:text-fg hover:underline"
                >
                  Read the platform limitations <ArrowRight size={13} strokeWidth={1.75} />
                </a>
              )}
            </Reveal>
          );
        })}
      </div>
    </Section>
  );
}
