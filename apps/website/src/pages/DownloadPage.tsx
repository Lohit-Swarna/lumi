import { m } from "motion/react";
import { Reveal } from "../components/ui/Reveal";
import { useReducedMotion } from "../lib/useReducedMotion";
import { Downloads } from "../sections/Downloads";
import { FAQ } from "../sections/FAQ";

const STEPS = [
  ["Download and open", "One installer for your Windows PC or Mac. Nothing else to install."],
  ["Sign in", "Use the Google or GitHub account you already have. Lumi gets itself ready the first time."],
  ["Start a call", "Lumi waits at the edge of your screen and asks before it joins your next meeting."],
];

export function DownloadPage() {
  const reduced = useReducedMotion();
  const fade = reduced ? {} : { initial: { opacity: 0, y: 20, filter: "blur(8px)" }, animate: { opacity: 1, y: 0, filter: "blur(0px)" }, transition: { duration: 1, ease: [0.22, 1, 0.36, 1] as const } };
  return (
    <>
      <section aria-labelledby="hero-title" className="relative overflow-hidden px-5 pb-16 pt-36 sm:pt-44">
        <div aria-hidden className="spotlight breathe pointer-events-none absolute left-1/2 top-[-320px] h-[900px] w-[1300px] -translate-x-1/2" />
        <m.div {...fade} className="relative mx-auto max-w-[1120px] text-center">
          <p className="text-[13px] uppercase tracking-[0.16em] text-muted">Download</p>
          <h1 id="hero-title" className="mx-auto mt-6 max-w-[900px] text-display text-ink">
            <span className="ink-fade">Get Lumi for</span> <em>your computer.</em>
          </h1>
          <p className="mx-auto mt-7 max-w-[560px] text-[18px] leading-relaxed text-muted sm:text-[20px]">
            Made for Windows and Mac. Free and open source, with no limits on meetings.
          </p>
        </m.div>
      </section>
      <Downloads />
      <section aria-labelledby="steps-title" className="px-5 pb-32">
        <div className="mx-auto max-w-[1120px]">
          <h2 id="steps-title" className="text-title text-ink">
            Ready in <em>three steps.</em>
          </h2>
          <ol className="mt-12 grid gap-4 md:grid-cols-3">
            {STEPS.map(([t, d], i) => (
              <Reveal as="li" key={t} delay={i * 0.06} className="frame-light">
                <div className="h-full rounded-[21px] bg-[var(--card-bg)] p-7">
                  <span className="font-[family-name:var(--font-serif)] text-[44px] italic leading-none text-lilac">{i + 1}</span>
                  <h3 className="mt-8 text-[20px] tracking-[-0.025em]">{t}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-muted">{d}</p>
                </div>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>
      <FAQ />
    </>
  );
}
