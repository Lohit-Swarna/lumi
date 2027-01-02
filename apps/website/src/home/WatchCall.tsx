import { Reveal } from "../components/ui/Reveal";
import { HeroStage } from "../stage/HeroStage";

/** The whole thing in one loop: Lumi asks, joins, writes, answers and shares the recap. */
export function WatchCall() {
  return (
    <section id="watch" aria-labelledby="watch-title" className="relative px-5 pb-10 pt-24 sm:pt-32">
      <Reveal className="mx-auto max-w-[760px] text-center">
        <p className="text-[15px] font-medium text-violet-brand">See it in a call</p>
        <h2 id="watch-title" className="mt-4 text-title text-ink">
          One call, <em>start to finish.</em>
        </h2>
        <p className="mx-auto mt-5 max-w-[34rem] text-[18px] leading-relaxed text-muted">It asks first, takes notes, opens a whiteboard when asked, answers a question and shares the recap.</p>
      </Reveal>
      <Reveal delay={0.1} className="mt-14">
        <HeroStage />
      </Reveal>
    </section>
  );
}
