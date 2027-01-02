import { m } from "motion/react";
import { HeroCTA } from "../components/HeroCTA";
import { HeroStage } from "../stage/HeroStage";
import { useReducedMotion } from "../lib/useReducedMotion";

const ease = [0.22, 1, 0.36, 1] as const;

export function HomeHero() {
  const reduced = useReducedMotion();
  const fade = (delay: number) =>
    reduced ? {} : { initial: { opacity: 0, y: 20, filter: "blur(8px)" }, animate: { opacity: 1, y: 0, filter: "blur(0px)" }, transition: { duration: 1, delay, ease } };
  return (
    <section id="top" aria-labelledby="hero-title" className="relative overflow-hidden px-5 pb-24 pt-32 sm:pt-40">
      <div aria-hidden className="spotlight breathe pointer-events-none absolute left-1/2 top-[-260px] h-[1000px] w-[1400px] -translate-x-1/2" />
      <div className="relative mx-auto flex max-w-[1120px] flex-col items-center text-center">
        <m.p {...fade(0)} className="glass inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[13px] text-muted">
          <span className="h-1.5 w-1.5 rounded-full bg-lilac shadow-[0_0_10px_rgba(214,204,255,0.9)]" aria-hidden />
          Free for Windows and Mac
        </m.p>
        <m.h1 {...fade(0.08)} id="hero-title" className="mt-8 text-display text-ink">
          <span className="ink-fade">Meetings,</span> <em>remembered.</em>
        </m.h1>
        <m.p {...fade(0.16)} className="mt-7 max-w-[600px] text-[18px] leading-relaxed text-muted sm:text-[20px]">
          Lumi is a little light at the edge of your screen. It joins your calls when you say so, keeps the notes, answers when
          you ask, and puts a whiteboard on screen in a sentence.
        </m.p>
        <m.div {...fade(0.24)} className="mt-10">
          <HeroCTA center />
        </m.div>
        <m.div {...(reduced ? {} : { initial: { opacity: 0, y: 40 }, animate: { opacity: 1, y: 0 }, transition: { duration: 1.1, delay: 0.35, ease } })} className="mt-20 w-full">
          <HeroStage />
        </m.div>
        <p className="mt-12 text-[13.5px] text-muted">Joins Google Meet, Microsoft Teams and Zoom as a participant called Lumi.</p>
      </div>
    </section>
  );
}
