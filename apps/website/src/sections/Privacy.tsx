import { GitHubIcon } from "../components/GitHubIcon";
import { Reveal } from "../components/ui/Reveal";
import { GITHUB_URL } from "../config";
import { Spark } from "./Hero";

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
    <section id="privacy" aria-labelledby="privacy-title" className="relative overflow-hidden bg-ink py-20 text-paper sm:py-28">
      <div className="page">
        <Reveal className="max-w-[900px]">
          <Spark size={36} />
          <h2 id="privacy-title" className="mt-6 text-title text-paper text-balance">
            What's said in your meetings stays on your computer.
          </h2>
          <p className="mt-6 max-w-[620px] text-[19px] leading-relaxed text-paper/75">
            Meetings hold the most private things people say out loud. Lumi is built so the only computer that hears them is yours.
            It's open source, so anyone can check.
          </p>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-7 inline-flex items-center gap-2 border-b-2 border-sun pb-0.5 text-[16px] font-semibold text-paper"
          >
            <GitHubIcon size={16} /> Read Lumi's code
          </a>
        </Reveal>
        <ul className="mt-16 grid gap-x-10 border-t-2 border-paper/20 sm:grid-cols-2 lg:grid-cols-3">
          {POINTS.map(([t, d], i) => (
            <Reveal as="li" key={t} delay={(i % 3) * 0.05} className="border-b-2 border-paper/20 py-7">
              <h3 className="text-[19px] font-bold">{t}</h3>
              <p className="mt-2 text-[15.5px] leading-relaxed text-paper/70">{d}</p>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}
