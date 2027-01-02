import { HeroCTA } from "../components/HeroCTA";
import { Mascot } from "../components/Mascot";

/** The end of the page: one last line and the downloads, with nothing in the way. */
export function Closing() {
  return (
    <section aria-labelledby="closing-title" className="px-5 pb-28 pt-28 sm:px-8 sm:pb-36 sm:pt-36">
      <div className="mx-auto max-w-[1152px] border-t border-line pt-16">
        <Mascot size={40} />
        <h2 id="closing-title" className="mt-6 max-w-[18ch] text-title text-ink">
          Bring Lumi to your next call. <em>It asks first.</em>
        </h2>
        <p className="mt-5 max-w-[32rem] text-[17px] leading-[1.6] text-muted">Free, open source, and set up in a few minutes.</p>
        <div className="mt-9">
          <HeroCTA />
        </div>
      </div>
    </section>
  );
}
