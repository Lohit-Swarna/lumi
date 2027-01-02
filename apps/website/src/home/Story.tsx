import { Arrow, asset, MarginNote, Shot } from "../components/Marks";

/**
 * One meeting, start to finish: the same made-up Weekly launch sync from the moment it starts to the notes
 * the next morning, told with real screens of the app. Each step gets a different shape on purpose.
 */
export function Story() {
  return (
    <section aria-labelledby="story-title" className="px-5 py-28 sm:py-36">
      <div className="mx-auto max-w-[1120px]">
        <h2 id="story-title" className="max-w-[18ch] text-title text-ink">
          One Tuesday call, <em>start to finish.</em>
        </h2>
        <p className="mt-5 max-w-[36rem] text-[18px] leading-relaxed text-muted">
          Priya, Sam, Lena and Diego are planning a spring launch. Here is what Lumi does during their weekly sync, and what's waiting
          afterwards.
        </p>

        <ol className="mt-20 space-y-28 sm:space-y-36">
          {/* 1. before */}
          <li className="grid gap-10 lg:grid-cols-[13rem_minmax(0,0.85fr)_minmax(0,1.6fr)] lg:gap-12">
            <Time at="9:58" label="Before the call" />
            <div>
              <h3 className="text-[26px] leading-tight tracking-[-0.02em] text-ink">It asks first.</h3>
              <p className="mt-3 text-[17px] leading-relaxed text-muted">
                The call opens and Lumi pops up beside it: join, or not now. If people from outside your company are on the invite, it says
                so, so you can check they're happy with notes being taken.
              </p>
            </div>
            <div className="relative self-center rounded-xl bg-[var(--well)] px-3 py-8 sm:px-5">
              <img src={asset("shots/prompt.webp")} width={1200} height={368} loading="lazy" decoding="async" className="h-auto w-full" alt="Lumi at the edge of the screen asking “Hey, can I join in?” for the Weekly launch sync, with Join and Not now buttons." />
            </div>
          </li>

          {/* 2. during */}
          <li className="grid gap-10 lg:grid-cols-[13rem_minmax(0,22rem)_minmax(0,1fr)] lg:gap-12">
            <Time at="10:14" label="In the middle of it" />
            <div className="relative mx-auto w-full max-w-[22rem] lg:order-none">
              <img src={asset("shots/panel.webp")} width={760} height={1057} loading="lazy" decoding="async" className="h-auto w-full" alt="Lumi's small window during the call, showing its answer to “How many people fit in Riverside Hall standing?” with the page it came from." />
            </div>
            <div className="self-center">
              <h3 className="text-[26px] leading-tight tracking-[-0.02em] text-ink">Ask without leaving the call.</h3>
              <p className="mt-3 text-[17px] leading-relaxed text-muted">
                Priya wonders how many people fit in Riverside Hall. She says “Hey Lumi” and asks. The answer shows up in seconds, with the page
                it came from, and Lumi only posts it in the call if you let it.
              </p>
              <div className="mt-8 hidden items-start gap-2 lg:flex">
                <Arrow flip curve="up" className="mt-2 w-16 shrink-0 rotate-[-8deg] text-violet-brand" />
                <MarginNote>Every answer shows where it came from, so you can check it.</MarginNote>
              </div>
            </div>
          </li>

          {/* 3. after */}
          <li className="grid gap-10 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-12">
            <Time at="10:47" label="After" />
            <div>
              <div className="max-w-[40rem]">
                <h3 className="text-[26px] leading-tight tracking-[-0.02em] text-ink">The notes are already there.</h3>
                <p className="mt-3 text-[17px] leading-relaxed text-muted">
                  Four to-dos, each with a name and a date. Tick them off, change them, or send the recap to everyone in one go. The whole
                  conversation is there too, if you need the exact words.
                </p>
              </div>
              <div className="frame-light mt-10 overflow-hidden">
                <div className="overflow-hidden rounded-[11px]">
                  <Shot name="actions" width={1600} height={676} alt="The action items of the Spring launch review: Sam books Riverside Hall by Friday, Priya sends the early-access invites, Lena finishes the catalog cover and Diego confirms the photos." />
                </div>
              </div>
            </div>
          </li>
        </ol>
      </div>
    </section>
  );
}

function Time({ at, label }: { at: string; label: string }) {
  return (
    <div className="flex items-baseline gap-3 border-t border-line pt-4 lg:block lg:border-t-0 lg:pt-1">
      <p className="text-[34px] font-semibold leading-none tracking-[-0.03em] text-ink">{at}</p>
      <p className="text-[15px] text-muted lg:mt-2">{label}</p>
    </div>
  );
}
