import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { HeroCTA } from "./Hero";

export function FinalCTA() {
  return (
    <section aria-labelledby="cta-title" className="relative overflow-hidden border-t border-line py-28 sm:py-36">
      <div aria-hidden className="cta-bg pointer-events-none absolute inset-0 -z-10" />
      <Reveal className="page flex flex-col items-center text-center">
        <Mascot size={112} state="asking" label="Lumi" />
        <h2 id="cta-title" className="mt-8 max-w-[760px] text-title font-semibold text-fg text-balance">
          Your next meeting could take its own notes.
        </h2>
        <p className="mt-5 max-w-[520px] text-[17px] leading-relaxed text-muted">Free, open source, and it always asks first.</p>
        <div className="mt-9">
          <HeroCTA center />
        </div>
      </Reveal>
    </section>
  );
}
