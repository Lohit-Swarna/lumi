import { HeroCTA } from "../components/HeroCTA";
import { Mascot } from "../components/Mascot";

/** The end of the page: a small Lumi and one last way to get it. */
export function Closing() {
  return (
    <section aria-labelledby="closing-title" className="px-5 pb-28 pt-8 sm:pb-36">
      <div className="mx-auto flex max-w-[1120px] flex-col gap-10 rounded-2xl border border-line bg-[var(--card-bg)] p-8 sm:p-12 md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-5">
          <Mascot size={56} className="mt-1 shrink-0" />
          <div>
            <h2 id="closing-title" className="text-[clamp(1.75rem,1.2rem+1.6vw,2.5rem)] leading-tight tracking-[-0.03em] text-ink">
              Try it on your next call.
            </h2>
            <p className="mt-2 max-w-[28rem] text-[16.5px] leading-relaxed text-muted">It asks first, it writes everything down, and it's free.</p>
          </div>
        </div>
        <HeroCTA />
      </div>
    </section>
  );
}
