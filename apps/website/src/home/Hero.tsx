import { HeroCTA } from "../components/HeroCTA";
import { Arrow, Shot } from "../components/Marks";

/** The top of the home page: what Lumi does in one line, then the real meeting page it leaves behind. */
export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="px-5 pt-32 sm:pt-40">
      <div className="mx-auto max-w-[1120px]">
        <p className="text-[15px] text-muted">For Windows and Mac. Free, and open source.</p>
        <h1 id="hero-title" className="mt-4 max-w-[15ch] text-display text-ink">
          Notes from every call, written <em>while you talk.</em>
        </h1>
        <div className="mt-7 grid gap-8 lg:grid-cols-[minmax(0,34rem)_1fr] lg:items-end">
          <p className="text-[18px] leading-[1.6] text-muted sm:text-[19px]">
            Lumi sits at the edge of your screen. When a Meet, Teams or Zoom call starts, it asks before it joins, then writes down what was
            decided, who's doing what, and by when. Say “Hey Lumi” and it answers, right there in the call.
          </p>
          <div className="lg:justify-self-end">
            <HeroCTA />
          </div>
        </div>
      </div>

      <figure className="relative mx-auto mt-16 max-w-[1240px] sm:mt-20">
        <div className="frame-light overflow-hidden">
          <div className="overflow-hidden rounded-[11px]">
            <div className="hidden sm:block">
              <Shot name="meeting" eager width={2000} height={1250} alt="Lumi's page for the Spring launch review: a short summary, the three decisions marked in yellow, and the notes, to-dos and transcript below." />
            </div>
            <div className="sm:hidden">
              <Shot name="meeting-m" eager width={1100} height={681} alt="The top of Lumi's page for the Spring launch review: a short summary and the three decisions, marked in yellow." />
            </div>
          </div>
        </div>
        {/* a note written on the picture, pointing at the decisions (wide screens only) */}
        <div aria-hidden className="pointer-events-none absolute right-[5%] top-[27%] hidden w-[17rem] rotate-[-2deg] lg:block">
          <p className="rounded-md bg-[var(--note-amber)] px-3 py-2 text-[15px] font-medium leading-snug text-ink shadow-[0_8px_20px_-12px_rgba(0,0,0,0.35)]">
            What was decided, marked in yellow so it's the first thing you read.
          </p>
          <Arrow flip className="-mt-1 ml-[-3.5rem] w-24 rotate-[18deg] text-ink/70" />
        </div>
        <figcaption className="mx-auto mt-5 max-w-[1120px] text-[14px] text-muted">
          The real Lumi, the morning after a 47-minute call. The meetings in these pictures are made up.
        </figcaption>
      </figure>
    </section>
  );
}
