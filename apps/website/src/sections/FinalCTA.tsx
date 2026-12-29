import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { HeroCTA } from "./Hero";

export function FinalCTA() {
  return (
    <section id="cta" aria-labelledby="cta-title" className="grain relative overflow-hidden border-b border-line">
      <div aria-hidden className="spotlight breathe pointer-events-none absolute left-1/2 top-[-80px] h-[820px] w-[1200px] -translate-x-1/2" />
      <div className="frame relative">
        <Reveal className="relative z-10 flex flex-col items-center px-5 py-28 text-center sm:py-36">
          <div className="lumi-glow">
            <Mascot size={120} state="asking" label="Lumi" />
          </div>
          <h2 id="cta-title" className="mt-12 max-w-[900px] text-display text-ink text-balance">
            Let Lumi take <em>the notes.</em>
          </h2>
          <p className="mt-6 max-w-[520px] text-[19px] leading-relaxed text-muted">Free, open source, and it always asks first.</p>
          <div className="mt-10">
            <HeroCTA center />
          </div>
        </Reveal>
      </div>
    </section>
  );
}
