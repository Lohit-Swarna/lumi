import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { HeroCTA, Spark } from "./Hero";

export function FinalCTA() {
  return (
    <section id="cta" aria-labelledby="cta-title" className="relative overflow-hidden border-t-2 border-ink bg-sun py-24 sm:py-32">
      <Reveal className="page flex flex-col items-center text-center">
        <div className="relative">
          <Spark size={30} className="absolute -left-10 top-2" />
          <Spark size={20} className="absolute -right-8 bottom-6" delay={1} />
          <Mascot size={150} state="asking" label="Lumi" />
        </div>
        <h2 id="cta-title" className="mt-8 max-w-[880px] text-display text-ink text-balance">
          Let Lumi take the notes.
        </h2>
        <p className="mt-6 max-w-[520px] text-[19px] leading-relaxed text-ink/80">Free, open source, and it always asks first.</p>
        <div className="mt-10">
          <HeroCTA center dark />
        </div>
      </Reveal>
    </section>
  );
}
