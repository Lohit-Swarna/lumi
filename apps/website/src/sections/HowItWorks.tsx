import { Download, Hand, Sparkles } from "lucide-react";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";

const STEPS = [
  {
    icon: Download,
    title: "Install it like any app",
    body: "Download Lumi, open it and sign in with Google or GitHub. It gets itself ready once, and that's the whole setup.",
  },
  {
    icon: Hand,
    title: "Say yes when it asks",
    body: "When a call starts, Lumi asks \u201cHey, can I join in?\u201d Say yes and it joins as a participant named Lumi. Say no and it stays out.",
  },
  {
    icon: Sparkles,
    title: "Stay in the conversation",
    body: "Lumi writes the notes and action items, answers when you say \u201cHey Lumi\u201d, and shares a recap before everyone leaves.",
  },
];

export function HowItWorks() {
  return (
    <Section id="how-it-works">
      <SectionHeader id="how-it-works" eyebrow="How it works" title="Three steps, then you forget it's there." />
      <ol className="mt-14 grid gap-4 md:grid-cols-3">
        {STEPS.map((s, i) => (
          <Reveal as="li" key={s.title} delay={i * 0.06} className="card group relative overflow-hidden p-7">
            <span aria-hidden className="absolute right-5 top-4 font-mono text-[44px] font-semibold leading-none text-line">
              {i + 1}
            </span>
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-violet-soft text-violet">
              <s.icon size={18} strokeWidth={1.75} />
            </span>
            <h3 className="mt-6 text-[18px] font-semibold tracking-[-0.01em] text-fg">{s.title}</h3>
            <p className="mt-2.5 text-[15px] leading-relaxed text-muted">{s.body}</p>
          </Reveal>
        ))}
      </ol>
    </Section>
  );
}
