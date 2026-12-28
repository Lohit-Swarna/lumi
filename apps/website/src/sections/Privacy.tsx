import { AudioLines, Bot, Eye, HardDrive, Trash2, UserCheck } from "lucide-react";
import { GitHubIcon } from "../components/GitHubIcon";
import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { Section } from "../components/ui/Section";
import { GITHUB_URL } from "../config";

const POINTS = [
  { icon: HardDrive, title: "Runs on your computer", body: "Listening, transcripts, answers and notes all happen on your own machine. Nothing is sent to a cloud." },
  { icon: AudioLines, title: "Keeps the words, never the audio", body: "Lumi saves the transcript and notes. The recording itself is never kept." },
  { icon: UserCheck, title: "Asks before it searches", body: "When an answer needs the web, Lumi asks first, and only the search words go out." },
  { icon: Bot, title: "Says it's an AI", body: "In the call it shows up as Lumi and says hello as an AI assistant. It never pretends to be a person." },
  { icon: Eye, title: "You can see it listening", body: "The orb shows rings while it listens and closes its eyes when it's paused." },
  { icon: Trash2, title: "Delete anything", body: "Remove one meeting or everything Lumi knows in one click. Export your notes whenever you like." },
];

export function Privacy() {
  return (
    <Section id="privacy" className="border-t border-line">
      <div className="grid gap-14 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
        <Reveal className="lg:sticky lg:top-28 lg:self-start">
          <p className="eyebrow flex items-center gap-2">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-violet" />
            Privacy
          </p>
          <h2 id="privacy-title" className="mt-4 text-title font-semibold text-fg text-balance">
            Your meetings never leave your computer.
          </h2>
          <p className="mt-5 text-[17px] leading-relaxed text-muted text-pretty">
            Meetings hold the most private things people say out loud. Lumi is built so the only computer that hears them is
            yours. And because it's open source, anyone can check.
          </p>
          <div className="mt-8 flex items-center gap-4 rounded-xl border border-line bg-surface-1 p-4">
            <Mascot size={44} state="listening" glow={false} />
            <p className="text-[14px] leading-relaxed text-muted">
              Every line of Lumi is public.{" "}
              <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-fg underline-offset-4 hover:underline">
                <GitHubIcon size={13} /> Read the code
              </a>
            </p>
          </div>
        </Reveal>
        <ul className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2">
          {POINTS.map((p, i) => (
            <Reveal as="li" key={p.title} delay={(i % 2) * 0.05} className="bg-surface-1 p-6 sm:p-7">
              <p.icon size={18} strokeWidth={1.75} className="text-violet" />
              <h3 className="mt-4 text-[15.5px] font-semibold text-fg">{p.title}</h3>
              <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted">{p.body}</p>
            </Reveal>
          ))}
        </ul>
      </div>
    </Section>
  );
}
