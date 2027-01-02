import { m } from "motion/react";
import { IconTile } from "../components/ui/IconTile";
import { Spotlight } from "../components/ui/Spotlight";
import { Eye, FileX, Globe, HardDrive, ShieldCheck, Trash2 } from "lucide-react";
import { GitHubIcon } from "../components/GitHubIcon";
import { LitText } from "../components/LitText";
import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { GITHUB_URL } from "../config";
import { Closing } from "../home/Closing";
import { useReducedMotion } from "../lib/useReducedMotion";
import { GOOGLE_PERMISSIONS_URL, GOOGLE_POLICY_URL, LAST_UPDATED, POLICY } from "./privacyPolicy";

const POINTS = [
  { icon: HardDrive, t: "It runs on your computer", d: "Listening, transcripts, answers and notes all happen on your own machine. There's no cloud copy of your meetings." },
  { icon: FileX, t: "It keeps words, not audio", d: "Lumi saves the transcript and the notes. The recording itself is never kept." },
  { icon: Globe, t: "It asks before it searches", d: "When an answer needs the web, Lumi asks you first, and only the search words go out. You can switch web search off." },
  { icon: ShieldCheck, t: "It says it's an AI", d: "In the call it shows up as Lumi and says hello as an AI assistant. It never pretends to be a person." },
  { icon: Eye, t: "You can see it listening", d: "Rings around Lumi mean it's listening. Closed eyes mean it's paused. Anyone can tell it to stop." },
  { icon: Trash2, t: "You can delete anything", d: "Remove one meeting or everything Lumi knows in one click, and export your notes whenever you like." },
];

const LEAVES = [
  ["Your meetings and notes", "Never. They stay on your computer."],
  ["The audio of a call", "Never kept, not even on your computer."],
  ["A web search", "Only the search words, and only after you say yes."],
  ["Signing in", "Your name and email, to the Google or GitHub account you choose."],
  ["Your calendar, if you connect it", "Never. Lumi reads it straight from Google onto your computer, read-only."],
];

/** Links inside the written policy: the words that become links, and where they go. */
const POLICY_LINKS: [string, string][] = [
  ["Google API Services User Data Policy", GOOGLE_POLICY_URL],
  ["Google account's connections page", GOOGLE_PERMISSIONS_URL],
  ["Lumi's GitHub page", `${GITHUB_URL}/issues`],
];

function withLinks(text: string) {
  const hit = POLICY_LINKS.find(([words]) => text.includes(words));
  if (!hit) return text;
  const [words, href] = hit;
  const [before, after] = text.split(words);
  return (
    <>
      {before}
      <a href={href} target="_blank" rel="noopener noreferrer" className="text-ink underline decoration-line underline-offset-4 hover:text-lilac">
        {words}
      </a>
      {after}
    </>
  );
}

export function PrivacyPage() {
  const reduced = useReducedMotion();
  const fade = reduced ? {} : { initial: { opacity: 0, y: 20, filter: "blur(8px)" }, animate: { opacity: 1, y: 0, filter: "blur(0px)" }, transition: { duration: 1, ease: [0.22, 1, 0.36, 1] as const } };
  return (
    <>
      <section aria-labelledby="hero-title" className="relative overflow-hidden px-5 pb-28 pt-36 sm:pt-44">
        <div className="mesh overflow-hidden" aria-hidden><i /></div>
        <m.div {...fade} className="relative mx-auto flex max-w-[1120px] flex-col items-center text-center">
          <div className="lumi-glow">
            <Mascot size={96} state="idle" />
          </div>
          <p className="mt-10 text-[15px] font-medium text-violet-brand">Privacy</p>
          <h1 id="hero-title" className="mx-auto mt-6 max-w-[960px] text-display text-ink">
            <span className="ink-fade">Your meetings stay</span> <em>yours.</em>
          </h1>
          <p className="mx-auto mt-7 max-w-[600px] text-[18px] leading-relaxed text-muted sm:text-[20px]">
            Meetings hold the most private things people say out loud. Lumi is built so the only computer that hears them is yours.
          </p>
        </m.div>
      </section>

      <section className="px-5 pb-32">
        <div className="mx-auto grid max-w-[1120px] gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {POINTS.map((p, i) => (
            <Reveal key={p.t} delay={(i % 3) * 0.05}>
              <Spotlight className="h-full rounded-2xl p-7">
                <IconTile icon={p.icon} tone={(["violet", "rose", "sky", "mint", "amber", "ink"] as const)[i % 6]} size={42} />
                <h2 className="mt-8 text-[20px] tracking-[-0.025em]">{p.t}</h2>
                <p className="mt-2 text-[15px] leading-relaxed text-muted">{p.d}</p>
              </Spotlight>
            </Reveal>
          ))}
        </div>
      </section>

      <section aria-labelledby="leaves-title" className="px-5 pb-32">
        <div className="mx-auto max-w-[1120px]">
          <h2 id="leaves-title" className="text-title text-ink">
            What leaves <em>your computer.</em>
          </h2>
          <dl className="mt-12 border-t border-line">
            {LEAVES.map(([k, v]) => (
              <div key={k} className="grid gap-2 border-b border-line py-6 sm:grid-cols-[1fr_1.4fr]">
                <dt className="text-[18px] tracking-[-0.02em]">{k}</dt>
                <dd className="text-[16px] text-muted">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 max-w-[640px] text-[14.5px] leading-relaxed text-muted">
            The first time you open Lumi it downloads what it needs to work, once. Signing in on this website uses only your name and email, to give you the download and, if you ask, tell you about new versions.
          </p>
        </div>
      </section>

      <section id="policy" aria-labelledby="policy-title" className="px-5 pb-32">
        <div className="mx-auto max-w-[760px]">
          <h2 id="policy-title" className="text-title text-ink">
            Privacy <em>policy.</em>
          </h2>
          <p className="mt-4 text-[14.5px] text-muted">Last updated {LAST_UPDATED}.</p>
          {POLICY.map((s) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`} className="mt-12">
              <h3 id={`${s.id}-title`} className="text-[20px] tracking-[-0.02em] text-ink">
                {s.title}
              </h3>
              {s.paragraphs.map((p) => (
                <p key={p.slice(0, 40)} className="mt-4 text-[16px] leading-relaxed text-muted">
                  {withLinks(p)}
                </p>
              ))}
            </section>
          ))}
        </div>
      </section>

      <section className="relative overflow-hidden px-5 pb-36">
        <div className="relative mx-auto max-w-[1000px] text-center">
          <LitText text="Don't take our word for it. Lumi is *open *source, so anyone can read exactly what it does." className="text-[clamp(2rem,1rem+3vw,3.8rem)] leading-[1.08] tracking-[-0.04em] text-ink" />
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className="glass mt-12 inline-flex h-12 items-center gap-2 rounded-full px-6 text-[15px] font-medium hover:bg-fx/10">
            <GitHubIcon size={16} /> Read Lumi's code
          </a>
        </div>
      </section>

      <Closing />
    </>
  );
}
