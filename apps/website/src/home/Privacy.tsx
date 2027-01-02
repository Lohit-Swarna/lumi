import { Check, Minus } from "lucide-react";
import { animate, useInView } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Spotlight } from "../components/ui/Spotlight";
import { Reveal } from "../components/ui/Reveal";
import { link } from "../lib/page";
import { useReducedMotion } from "../lib/useReducedMotion";

/** A number that counts up once when it scrolls into view. */
function Count({ to, suffix = "" }: { to: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: "-10% 0px" });
  const reduced = useReducedMotion();
  const [v, setV] = useState(reduced ? to : 0);
  useEffect(() => {
    if (!inView || reduced) return;
    const c = animate(0, to, { duration: 1.2, ease: [0.22, 1, 0.36, 1], onUpdate: (x) => setV(Math.round(x)) });
    return () => c.stop();
  }, [inView, reduced, to]);
  return <span ref={ref} className="tabular-nums">{v}{suffix}</span>;
}

const FACTS: { n: number; suffix?: string; label: string }[] = [
  { n: 0, label: "recordings kept. Lumi saves the words, never the sound" },
  { n: 100, suffix: "%", label: "of the listening and notes happen on your computer" },
  { n: 3, label: "meeting apps it joins: Meet, Teams and Zoom" },
  { n: 15, label: "places to send notes, from Slack to Salesforce" },
];

const ROWS: [string, boolean, string][] = [
  ["Where the call is turned into text", true, "Usually on the company's servers"],
  ["Recording of the call", true, "Often kept in the cloud"],
  ["Asks before joining every call", true, "Often joins on its own"],
  ["Tells everyone it's an AI", true, "Varies"],
  ["Price", true, "Monthly plan for most features"],
  ["Code anyone can read", true, "Closed"],
];
const LUMI = ["On your computer", "Never saved", "Yes, by default", "Yes, in the chat", "Free", "Open source"];

/** Numbers that are true, and a side-by-side with a typical cloud note-taker. */
export function PrivacyCompare() {
  return (
    <section id="privacy-compare" aria-labelledby="privacy-title" className="px-5 py-28 sm:py-36">
      <div className="mx-auto max-w-[1180px]">
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FACTS.map((f, k) => (
            <Reveal as="li" key={f.label} delay={k * 0.06}>
              <Spotlight className="h-full rounded-2xl p-6">
                <p className="hl text-[56px] font-extrabold leading-none tracking-[-0.045em]">
                  <Count to={f.n} suffix={f.suffix} />
                </p>
                <p className="mt-3 text-[15px] leading-snug text-muted">{f.label}</p>
              </Spotlight>
            </Reveal>
          ))}
        </ul>

        <div className="mt-24 grid gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <Reveal>
            <p className="text-[15px] font-medium text-violet-brand">Privacy</p>
            <h2 id="privacy-title" className="mt-4 text-title text-ink">
              Your meetings stay on <em>your computer.</em>
            </h2>
            <p className="mt-5 text-[17px] leading-relaxed text-muted">
              Most note-takers send your calls to their servers. Lumi does the listening on your own machine, so there's nothing to upload and
              nothing to leak.
            </p>
            <a href={link("privacy")} className="mt-8 inline-flex h-11 items-center rounded-xl border border-[rgb(var(--fx)/0.2)] px-5 text-[15px] font-medium text-ink transition-colors hover:border-[rgb(var(--fx)/0.45)]">
              How Lumi keeps things private
            </a>
          </Reveal>
          <Reveal className="glass overflow-hidden rounded-3xl">
            <table className="w-full text-left text-[14.5px]">
              <thead>
                <tr className="border-b border-[var(--glass-line)]">
                  <th scope="col" className="p-4 font-medium text-muted sm:p-5"><span className="sr-only">Question</span></th>
                  <th scope="col" className="p-4 text-[15.5px] font-semibold text-ink sm:p-5">Lumi</th>
                  <th scope="col" className="p-4 font-medium text-muted sm:p-5">A typical cloud note-taker</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map(([q, , other], k) => (
                  <tr key={q} className="border-b border-[var(--glass-line)] last:border-0">
                    <th scope="row" className="p-4 font-normal text-muted sm:p-5">{q}</th>
                    <td className="p-4 text-ink sm:p-5">
                      <span className="flex items-center gap-2 font-medium"><Check size={16} strokeWidth={2.5} className="shrink-0 text-[var(--mm-green)]" />{LUMI[k]}</span>
                    </td>
                    <td className="p-4 text-muted sm:p-5">
                      <span className="flex items-center gap-2"><Minus size={16} className="shrink-0 opacity-60" />{other}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
