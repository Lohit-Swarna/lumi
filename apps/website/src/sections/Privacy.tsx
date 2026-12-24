import { AudioLines, BadgeInfo, Eye, Globe, HardDrive, Hand, MicOff, Monitor, Trash2, Users, type LucideIcon } from "lucide-react";
import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";

export const POINTS: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: HardDrive,
    title: "Everything happens on your computer",
    body: "Listening, transcription, answers, translation and notes all run on your own machine. No recording or transcript is sent anywhere.",
  },
  {
    icon: AudioLines,
    title: "The words, never the audio",
    body: "Lumi keeps the transcript and the notes of a meeting. The audio itself is never saved.",
  },
  {
    icon: Monitor,
    title: "A look at the screen, only when asked",
    body: "Lumi looks at a shared screen only when someone asks what's on it. It keeps the description, never the picture.",
  },
  {
    icon: MicOff,
    title: "Anyone can stop it",
    body: "Anyone in the call can say \u201cLumi, stop listening\u201d. It stops right away, says so in the chat and leaves.",
  },
  {
    icon: Globe,
    title: "It asks before it searches",
    body: "When a question needs the web, Lumi asks you first: once, for this meeting, always, or not at all. Only the search words go out.",
  },
  {
    icon: Users,
    title: "Careful with outside guests",
    body: "When someone from outside your team is in the call, Lumi keeps its answers and recaps to you, or stays out of the meeting. Your choice.",
  },
  {
    icon: Hand,
    title: "It always asks",
    body: "Lumi never joins a meeting you didn't agree to, unless you choose a level that lets it. You can pause it at any time.",
  },
  {
    icon: BadgeInfo,
    title: "It says it's an AI",
    body: "When Lumi joins a call as a participant, it shows up under its own name and says hello in the chat as an AI assistant. It never pretends to be a person.",
  },
  {
    icon: Eye,
    title: "You can see when it's listening",
    body: "The orb shows rings while it listens and closes its eyes when it's paused. No guessing, no hidden recording.",
  },
  {
    icon: Trash2,
    title: "Delete anything, or everything",
    body: "Remove one meeting or wipe all of Lumi's notes and memory in one click. Your notes are yours to export, too.",
  },
];

export function Privacy() {
  return (
    <Section id="privacy" className="border-t border-line">
      <div className="grid gap-14 lg:grid-cols-[0.9fr_1.1fr] lg:gap-20">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <SectionHeader id="privacy" eyebrow="Privacy" title="Runs on your computer. Your meetings never leave it.">
            Meetings hold the most private things people say out loud. Lumi is built so that the only computer that hears
            them is yours.
          </SectionHeader>
          <Reveal delay={0.05}>
            <div className="mt-8 flex max-w-md items-start gap-4 rounded-lg border border-line bg-surface-1 p-4">
              <Mascot size={40} state="listening" className="mt-0.5" />
              <p className="text-[13.5px] leading-relaxed text-muted">
                Lumi asks before it looks anything up, and then only the search words go out to the web, never the audio
                or the transcript. Prefer no web at all? Set web search to Never.
              </p>
            </div>
          </Reveal>
        </div>
        <ul className="grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2">
          {POINTS.map((p, i) => {
            const Icon = p.icon;
            return (
              <Reveal as="li" key={p.title} delay={(i % 2) * 0.05} className={`bg-bg p-6 sm:p-7 ${i === 0 || (i === POINTS.length - 1 && i % 2 === 1) ? "sm:col-span-2" : ""}`}>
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
