import { Eye, HardDrive, Lock, ServerCog, Trash2, UserCheck, type LucideIcon } from "lucide-react";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";

const POINTS: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: HardDrive,
    title: "Runs where you put it",
    body: "A laptop, a workstation or a server in your office. The transcript database, models and search engine all live there.",
  },
  {
    icon: Lock,
    title: "Audio stays on your server",
    body: "Speech is transcribed locally by Whisper. No recording, transcript or question is sent to a cloud speech or AI service.",
  },
  {
    icon: ServerCog,
    title: "No third-party AI",
    body: "Answers come from an open-weight model in Ollama on your hardware. There are no API keys to paste and nothing to bill.",
  },
  {
    icon: UserCheck,
    title: "Consent and visibility",
    body: "Consent is required by default. In participant mode, Nova appears under its own name with an \u201cAI assistant\u201d tile and announces itself in the chat.",
  },
  {
    icon: Trash2,
    title: "Retention and deletion",
    body: "Set how many days to keep meetings, delete a meeting's memory, or wipe all data with one call. Exports are yours.",
  },
  {
    icon: Eye,
    title: "Inspectable by design",
    body: "Open source end to end. The activity log shows every search query and page the agent read, so nothing happens out of sight.",
  },
];

export function Privacy() {
  return (
    <Section id="privacy" className="border-t border-line">
      <div className="grid gap-14 lg:grid-cols-[0.9fr_1.1fr] lg:gap-20">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <SectionHeader id="privacy" eyebrow="Privacy" title="Your meetings stay yours.">
            Meetings hold the most sensitive things a team says out loud. MeetMind AI is built so that the only computer
            that hears them is one you control.
          </SectionHeader>
          <Reveal delay={0.05}>
            <p className="mt-6 max-w-md text-[13.5px] leading-relaxed text-faint">
              The one exception you choose: web searches. When a question needs current facts, your SearXNG instance sends
              the search query (not the audio, not the transcript) to the search engines you enable.
            </p>
          </Reveal>
        </div>
        <ul className="grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2">
          {POINTS.map((p, i) => {
            const Icon = p.icon;
            return (
              <Reveal as="li" key={p.title} delay={(i % 2) * 0.05} className="bg-bg p-6 sm:p-7">
                <Icon size={18} strokeWidth={1.75} className="text-violet" aria-hidden />
                <h3 className="mt-4 text-[15px] font-semibold tracking-[-0.01em] text-fg">{p.title}</h3>
                <p className="mt-2 text-[14px] leading-relaxed text-muted">{p.body}</p>
              </Reveal>
            );
          })}
        </ul>
      </div>
    </Section>
  );
}
