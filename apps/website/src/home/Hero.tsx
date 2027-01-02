import { ArrowRight } from "lucide-react";
import { m } from "motion/react";
import { HeroCTA } from "../components/HeroCTA";
import { link } from "../lib/page";
import { useReducedMotion } from "../lib/useReducedMotion";
import { HeroStage } from "../stage/HeroStage";
import { WorksWith } from "./WorksWith";

const ease = [0.22, 1, 0.36, 1] as const;

/** The top of the home page: soft colour, one clear line, the two downloads, and the product playing in a glass window. */
export function Hero() {
  const reduced = useReducedMotion();
  const rise = (i: number) => (reduced ? {} : { initial: { opacity: 0, y: 18 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.7, delay: 0.08 * i, ease } });
  return (
    <section aria-labelledby="hero-title" className="relative overflow-hidden px-5 pb-10 pt-32 sm:pt-40">
      <div className="mesh overflow-hidden" aria-hidden><i /></div>
      <div className="relative mx-auto max-w-[1120px] text-center">
        <m.a {...rise(0)} href={link("home", "hey-lumi")} className="glass inline-flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3.5 text-[13.5px] text-ink">
          <span className="rounded-full bg-ink px-2 py-0.5 text-[12px] font-medium text-paper">New</span>
          Slash commands in every call
          <ArrowRight size={14} className="text-muted" />
        </m.a>
        <m.h1 {...rise(1)} id="hero-title" className="mx-auto mt-7 max-w-[16ch] text-display text-ink">
          Notes from every call, written <em>while you talk.</em>
        </m.h1>
        <m.p {...rise(2)} className="mx-auto mt-6 max-w-[40rem] text-[18px] leading-[1.6] text-muted sm:text-[19px]">
          Lumi sits at the edge of your screen. When a Meet, Teams or Zoom call starts, it asks before it joins, then writes down what was
          decided and who's doing what. Say “Hey Lumi” and it answers, right there in the call.
        </m.p>
        <m.div {...rise(3)} className="mt-9 flex justify-center">
          <HeroCTA center />
        </m.div>
      </div>
      <m.div {...(reduced ? {} : { initial: { opacity: 0, y: 40 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.9, delay: 0.35, ease } })} className="relative mt-16 sm:mt-20">
        <HeroStage />
      </m.div>
      <div className="relative mt-20">
        <WorksWith />
      </div>
    </section>
  );
}
