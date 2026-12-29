import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { HeroCTA } from "./Hero";

export function FinalCTA() {
  return (
    <section id="cta" aria-labelledby="cta-title" className="border-b border-line">
      <div className="frame relative overflow-hidden">
        <Reveal className="relative z-10 flex flex-col items-center px-5 pb-[200px] pt-24 text-center sm:pb-[260px] sm:pt-32">
          <h2 id="cta-title" className=" max-w-[900px] text-display text-ink text-balance">
            Let Lumi take the notes.
          </h2>
          <p className="mt-6 max-w-[520px] text-[19px] leading-relaxed text-muted">Free, open source, and it always asks first.</p>
          <div className="mt-10">
            <HeroCTA center />
          </div>
        </Reveal>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 flex h-[150px] items-end sm:h-[200px]">
          <div className="h-[55%] flex-[2] bg-lilac" />
          <div className="h-full flex-[1] rounded-t-full bg-violet-brand" />
          <div className="h-[35%] flex-[1.4] bg-sun" />
          <div className="h-[75%] flex-[1] rounded-t-[50%] bg-lilac" />
          <div className="h-[45%] flex-[2.2] bg-ink" />
          <div className="h-[90%] flex-[1] bg-sun" />
          <div className="h-[60%] flex-[1.6] rounded-tl-full bg-violet-brand" />
        </div>
        <div className="absolute bottom-[67px] left-[57%] z-10 sm:bottom-[90px]">
          <Mascot size={72} state="asking" tone="lilac" label="Lumi" className="h-auto w-[48px] sm:w-[72px]" />
        </div>
      </div>
    </section>
  );
}
