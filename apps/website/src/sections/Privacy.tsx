import { GitHubIcon } from "../components/GitHubIcon";
import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { cn } from "../lib/cn";
import { gridCell } from "../lib/gridCell";
import { Section, SectionHeader } from "../components/ui/Section";
import { GITHUB_URL } from "../config";

const POINTS = [
  ["It runs on your computer", "Listening, transcripts, answers and notes all happen on your own machine. There's no cloud copy."],
  ["It keeps words, not audio", "Lumi saves the transcript and the notes. The recording itself is never kept."],
  ["It asks before it searches", "When an answer needs the web, Lumi asks you first, and only the search words go out."],
  ["It says it's an AI", "In the call it shows up as Lumi and says hello as an AI assistant. It never pretends to be a person."],
  ["You can see it listening", "Lumi shows rings while it listens and closes its eyes when it's paused."],
  ["You can delete anything", "Remove one meeting or everything Lumi knows in one click, and export your notes whenever you like."],
];

export function Privacy() {
  return (
    <Section id="privacy" dark>
      <div className="relative">
        <SectionHeader id="privacy" eyebrow="Privacy" dark title={<>What's said in your meetings <em>stays on your computer.</em></>}>
          Meetings hold the most private things people say out loud. Lumi is built so the only computer that hears them is yours.
          It's open source, so anyone can check.
        </SectionHeader>
        <div className="px-5 pb-14 sm:px-10">
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="glass inline-flex h-11 items-center gap-2 rounded-full px-5 text-[15px] font-medium text-ink transition-colors hover:bg-white/10"
          >
            <GitHubIcon size={16} /> Read Lumi's code
          </a>
        </div>
        <div aria-hidden className="spotlight pointer-events-none absolute -right-40 -top-40 h-[640px] w-[640px]" />
        <div aria-hidden className="lumi-glow pointer-events-none absolute right-24 top-28 hidden lg:block">
          <Mascot size={130} state="idle" />
        </div>
      </div>
      <ul className="grid border-t border-line sm:grid-cols-2 lg:grid-cols-3">
        {POINTS.map(([t, d], i) => (
          <Reveal
            as="li"
            key={t}
            delay={(i % 3) * 0.05}
            className={cn("border-line p-5 sm:p-8", gridCell(i, POINTS.length))}
          >
            <h3 className="text-[20px] tracking-[-0.02em]">{t}</h3>
            <p className="mt-2.5 text-[15.5px] leading-relaxed text-muted">{d}</p>
          </Reveal>
        ))}
      </ul>
    </Section>
  );
}
