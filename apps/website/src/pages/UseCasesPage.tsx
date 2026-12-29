import { lazy, Suspense } from "react";
import { m } from "motion/react";
import { Reveal } from "../components/ui/Reveal";
import { COMMANDS } from "../home/Commands";
import { AskFirst } from "../home/Bento";
import { Closing } from "../home/Rest";
import { cn } from "../lib/cn";
import { useReducedMotion } from "../lib/useReducedMotion";
import { LEVELS } from "../sections/permissions";

const DemoApp = lazy(() => import("../demo/DemoApp"));

const STORIES: Record<string, { when: string; body: string }> = {
  whiteboard: {
    when: "When a call turns into planning",
    body: "A whiteboard opens on your screen and fills in as people talk. Ideas become notes, related ones get linked, and who said what stays with each one. When the call ends, the board is saved with the meeting.",
  },
  decided: {
    when: "When nobody remembers",
    body: "Lumi looks back through your earlier meetings and answers in a sentence, with the meetings it heard it in, so you can check.",
  },
  screen: {
    when: "When someone shares a chart",
    body: "Lumi reads the slide or chart on the shared screen and sums it up, for anyone who joined late or can't see it well.",
  },
  translate: {
    when: "When the call has more than one language",
    body: "Follow along line by line in your language, on your screen, while people speak in theirs.",
  },
  draft: {
    when: "When a discussion should become a document",
    body: "A doc opens and takes shape from what was said: the decisions, the open questions and who does what. You edit it like any doc.",
  },
  recap: {
    when: "When the call wraps up",
    body: "A ready email opens in your own Gmail or Outlook, addressed to the people in the call. You read it and press send.",
  },
  stop: {
    when: "Whenever anyone wants it gone",
    body: "Anyone in the call can say it, or type /stop in the chat. Lumi stops at once, says so in the chat and leaves.",
  },
};

export function UseCasesPage() {
  const reduced = useReducedMotion();
  const fade = reduced ? {} : { initial: { opacity: 0, y: 20, filter: "blur(8px)" }, animate: { opacity: 1, y: 0, filter: "blur(0px)" }, transition: { duration: 1, ease: [0.22, 1, 0.36, 1] as const } };
  return (
    <>
      <section aria-labelledby="hero-title" className="relative overflow-hidden px-5 pb-24 pt-36 sm:pt-44">
        <div aria-hidden className="spotlight breathe pointer-events-none absolute left-1/2 top-[-300px] h-[900px] w-[1300px] -translate-x-1/2" />
        <m.div {...fade} className="relative mx-auto max-w-[1120px] text-center">
          <p className="text-[13px] uppercase tracking-[0.16em] text-muted">Use cases</p>
          <h1 id="hero-title" className="mx-auto mt-6 max-w-[900px] text-display text-ink">
            <span className="ink-fade">One sentence</span> <em>away.</em>
          </h1>
          <p className="mx-auto mt-7 max-w-[580px] text-[18px] leading-relaxed text-muted sm:text-[20px]">
            Everything Lumi does starts with “Hey Lumi”. Here's what people ask for most, and what shows up on screen when they do.
          </p>
        </m.div>
      </section>

      <div className="px-5">
        <div className="mx-auto max-w-[1120px] space-y-28 pb-32 sm:space-y-40">
          {COMMANDS.map((c, i) => {
            const story = STORIES[c.id]!;
            return (
              <Reveal key={c.id} className={cn("grid items-center gap-10 lg:grid-cols-2 lg:gap-16")}>
                <div className={cn(i % 2 === 1 && "lg:order-2")}>
                  <p className="flex items-center gap-2 text-[13px] uppercase tracking-[0.16em] text-muted">
                    <c.icon size={15} strokeWidth={1.5} className="text-lilac" /> {story.when}
                  </p>
                  <h2 className="mt-5 text-[clamp(2.2rem,1.4rem+2.6vw,3.8rem)] leading-[1.02] tracking-[-0.045em] text-ink">
                    <span className="text-muted">“Hey Lumi,</span> <em>{c.say.charAt(0).toLowerCase() + c.say.slice(1)}”</em>
                  </h2>
                  <p className="mt-6 max-w-[480px] text-[17px] leading-relaxed text-muted">{story.body}</p>
                </div>
                <div className="frame-light h-[380px] sm:h-[420px]">
                  <div className="h-full overflow-hidden rounded-[21px] bg-[var(--panel)]">{c.view()}</div>
                </div>
              </Reveal>
            );
          })}
        </div>
      </div>

      <section id="rules" aria-labelledby="rules-title" className="px-5 pb-32">
        <div className="mx-auto max-w-[1120px]">
          <div className="max-w-[720px]">
            <p className="text-[13px] uppercase tracking-[0.16em] text-muted">Your rules</p>
            <h2 id="rules-title" className="mt-5 text-title text-ink">
              You decide <em>when it joins.</em>
            </h2>
            <p className="mt-6 max-w-[560px] text-[18px] leading-relaxed text-muted">
              Out of the box Lumi always asks. Pick how forward it should be, give each meeting app its own rule, or pause it until tomorrow.
            </p>
          </div>
          <div className="mt-14 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
            <div className="frame-light">
              <div className="h-full rounded-[21px] bg-[var(--card-bg)]">
                <AskFirst />
              </div>
            </div>
            <div className="frame-light">
              <ul className="h-full divide-y divide-fx/[0.07] rounded-[21px] bg-[var(--card-bg)]">
                {LEVELS.map((l) => (
                  <li key={l.id} className="px-6 py-4">
                    <p className="text-[15.5px]">
                      {l.title} {l.tag && <span className="ml-1.5 rounded-full border border-fx/10 px-2 py-0.5 text-[11.5px] text-muted">{l.tag}</span>}
                    </p>
                    <p className="mt-1 text-[14px] text-muted">{l.short}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section id="demo" aria-labelledby="demo-title" className="px-5 pb-32">
        <div className="mx-auto max-w-[1120px]">
          <div className="max-w-[720px]">
            <p className="text-[13px] uppercase tracking-[0.16em] text-muted">Try it</p>
            <h2 id="demo-title" className="mt-5 text-title text-ink">
              Sit in on a <em>pretend meeting.</em>
            </h2>
            <p className="mt-6 max-w-[560px] text-[18px] leading-relaxed text-muted">
              A short scripted call, right here in your browser. Pick a question for Lumi and press Play. Nothing here is recorded.
            </p>
          </div>
          <div className="mt-12">
            <Suspense fallback={<div className="h-[700px]" aria-busy="true" />}>
              <DemoApp />
            </Suspense>
          </div>
        </div>
      </section>

      <Closing />
    </>
  );
}
