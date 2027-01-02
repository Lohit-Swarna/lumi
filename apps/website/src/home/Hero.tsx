import { HeroCTA } from "../components/HeroCTA";
import { Shot } from "../components/Marks";
import { LogoRow } from "./WorksWith";

/** The top of the home page: a quiet headline, the downloads, and one large window of the real app. */
export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="px-5 pt-28 sm:px-8 sm:pt-36">
      <div className="mx-auto max-w-[1152px]">
        <p className="inline-flex items-center gap-2.5 rounded-full border border-line py-1 pl-1.5 pr-3 text-[13px] text-muted">
          <span className="rounded-full bg-fx/[0.08] px-2 py-px font-medium text-ink">New</span>
          Type /summary or /actions in the call chat
        </p>
        <h1 id="hero-title" className="mt-7 max-w-[20ch] text-display text-ink">
          Every call, written down. <em className="block max-sm:inline">On your computer.</em>
        </h1>
        <p className="mt-6 max-w-[34rem] text-[18px] leading-[1.55] text-muted sm:text-[19px]">
          Lumi joins your calls when you say yes, then writes down <strong className="font-medium text-ink">what was decided</strong> and{" "}
          <strong className="font-medium text-ink">who is doing what</strong>. Nothing is recorded, and nothing leaves your machine.
        </p>
        <div className="mt-9">
          <HeroCTA />
        </div>
        <div className="app-window fade-out mt-14 sm:mt-16 max-sm:-mr-5 max-sm:rounded-r-none max-sm:border-r-0">
          <div className="max-sm:hidden">
            <Shot name="app" width={2880} height={1800} eager alt="Lumi showing the Spring launch review: a short summary, the three decisions highlighted, and the meeting's numbers." />
          </div>
          <div className="sm:hidden">
            <Shot name="app" suffix="-content" width={1560} height={730} eager alt="Lumi's summary of the Spring launch review, with the three decisions highlighted." />
          </div>
        </div>
      </div>
      <div className="mx-auto mt-4 max-w-[1152px]">
        <LogoRow />
      </div>
    </section>
  );
}
