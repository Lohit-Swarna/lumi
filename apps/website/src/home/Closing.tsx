import { HeroCTA } from "../components/HeroCTA";
import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";

/** The end of the page: Lumi, one last line, and the downloads, on a glass card over soft colour. */
export function Closing() {
  return (
    <section aria-labelledby="closing-title" className="px-5 pb-28 sm:pb-36">
      <Reveal className="relative mx-auto max-w-[1180px] overflow-hidden rounded-[32px]">
        <div className="mesh overflow-hidden" aria-hidden><i /></div>
        <div className="glass relative flex flex-col items-center rounded-[32px] px-6 py-16 text-center sm:py-24">
          <Mascot size={84} state="asking" className="drop-shadow-[0_18px_30px_rgba(90,62,214,0.4)]" />
          <h2 id="closing-title" className="mt-8 max-w-[18ch] text-title text-ink">
            Bring Lumi to <em>your next call.</em>
          </h2>
          <p className="mt-5 max-w-[32rem] text-[18px] leading-relaxed text-muted">It asks first, writes everything down, and costs nothing. Set up takes a few minutes.</p>
          <div className="mt-9">
            <HeroCTA center />
          </div>
        </div>
      </Reveal>
    </section>
  );
}
