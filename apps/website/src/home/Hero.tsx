import { ArrowRight } from "lucide-react";
import { m } from "motion/react";
import { HeroCTA } from "../components/HeroCTA";
import { link } from "../lib/page";
import { useReducedMotion } from "../lib/useReducedMotion";
import { HeroArt } from "./HeroArt";
import { WorksWith } from "./WorksWith";

const ease = [0.22, 1, 0.36, 1] as const;

/** The top of the home page: a confident line on the left, the product in layers on the right. */
export function Hero() {
  const reduced = useReducedMotion();
  const rise = (i: number) => (reduced ? {} : { initial: { opacity: 0, y: 22 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.8, delay: 0.08 * i, ease } });
  return (
    <section aria-labelledby="hero-title" className="relative overflow-hidden px-5 pb-10 pt-28 sm:pt-36">
      <div className="mesh overflow-hidden" aria-hidden><i /></div>
      <div className="relative mx-auto grid max-w-[1240px] grid-cols-1 items-center gap-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-10">
        <div className="min-w-0 text-center lg:text-left">
          <m.a {...rise(0)} href={link("home", "hey-lumi")} className="glass group inline-flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3.5 text-[13.5px] text-ink transition-colors hover:bg-fx/[0.06]">
            <span className="rounded-full bg-gradient-to-r from-[#6a4fe6] to-[#c2407e] px-2 py-0.5 text-[12px] font-semibold text-white">New</span>
            Slash commands in every call
            <ArrowRight size={14} className="text-muted transition-transform group-hover:translate-x-0.5" />
          </m.a>
          <m.h1 {...rise(1)} id="hero-title" className="mx-auto mt-7 max-w-[14ch] text-display text-ink lg:mx-0">
            Notes from every call, written <em>while you talk.</em>
          </m.h1>
          <m.p {...rise(2)} className="mx-auto mt-7 max-w-[34rem] text-[18px] leading-[1.6] text-muted sm:text-[19.5px] lg:mx-0">
            Lumi sits at the edge of your screen. When a Meet, Teams or Zoom call starts, it asks before it joins, then writes down what was decided and
            who's doing what. Say “Hey Lumi” and it answers, right in the call.
          </m.p>
          <m.div {...rise(3)} className="mt-9 flex justify-center lg:justify-start">
            <HeroCTA center lgLeft />
          </m.div>
        </div>
        <m.div {...(reduced ? {} : { initial: { opacity: 0, y: 40, scale: 0.97 }, animate: { opacity: 1, y: 0, scale: 1 }, transition: { duration: 1, delay: 0.25, ease } })} className="min-w-0">
          <HeroArt />
        </m.div>
      </div>
      <div className="relative mt-24 sm:mt-28">
        <WorksWith />
      </div>
    </section>
  );
}
