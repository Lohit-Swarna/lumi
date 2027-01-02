import { HeroCTA } from "../components/HeroCTA";
import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";

/** The end of the page: Lumi on a painted card, one last line, and the downloads. */
export function Closing() {
  return (
    <section aria-labelledby="closing-title" className="px-5 pb-28 sm:pb-36">
      <Reveal className="art-card grain-soft relative mx-auto max-w-[1240px] overflow-hidden rounded-[36px]">
        <svg viewBox="0 0 400 300" className="absolute inset-0 h-full w-full opacity-[0.18]" preserveAspectRatio="none" aria-hidden>
          {Array.from({ length: 12 }, (_, i) => (
            <path key={i} d={`M0 ${30 + i * 24} Q 100 ${20 + i * 24 + (i % 2 ? 10 : -10)} 200 ${30 + i * 24} T 400 ${30 + i * 24}`} stroke="white" strokeWidth="1" fill="none" />
          ))}
        </svg>
        <div className="relative flex flex-col items-center px-6 py-20 text-center sm:py-28">
          <Mascot size={88} state="asking" className="drop-shadow-[0_18px_30px_rgba(30,10,80,0.45)]" />
          <h2 id="closing-title" className="mt-8 max-w-[16ch] text-title text-white [&_em]:bg-none [&_em]:text-white">
            Bring Lumi to your next call.
          </h2>
          <p className="mt-5 max-w-[32rem] text-[18px] leading-relaxed text-white/85">It asks first, writes everything down, and costs nothing. Set up takes a few minutes.</p>
          <div className="closing-cta mt-9 text-white">
            <HeroCTA center />
          </div>
        </div>
      </Reveal>
    </section>
  );
}
