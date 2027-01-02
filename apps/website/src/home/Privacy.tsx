import { Check, Minus } from "lucide-react";
import { link } from "../lib/page";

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

/** Privacy in plain facts, and a side-by-side with a typical cloud note-taker. */
export function PrivacyCompare() {
  return (
    <section id="privacy-compare" aria-labelledby="privacy-title" className="scroll-mt-24 px-5 pt-24 sm:px-8 sm:pt-32">
      <div className="mx-auto max-w-[1152px]">
        <p className="mono text-[12px] text-muted">
          07<span className="px-2 opacity-40">/</span>Privacy
        </p>
        <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-end lg:gap-16">
          <h2 id="privacy-title" className="max-w-[18ch] text-title text-ink">
            Your meetings stay <em>on your computer.</em>
          </h2>
          <p className="max-w-[30rem] text-[17px] leading-[1.6] text-muted">
            Most note-takers send your calls to their servers. Lumi does the listening on your own machine, so there's nothing to upload and nothing to leak.{" "}
            <a href={link("privacy")} className="text-ink underline decoration-[rgb(var(--fx)/0.3)] underline-offset-4 hover:decoration-[rgb(var(--fx)/0.7)]">How Lumi keeps things private</a>
          </p>
        </div>
        <ul className="mt-10 grid border-t border-line sm:grid-cols-2 lg:grid-cols-4">
          {FACTS.map((f, i) => (
            <li key={f.label} className={"border-b border-line py-7 lg:border-b-0 " + (i > 0 ? "lg:border-l lg:pl-6" : "") + (i % 2 ? " sm:border-l sm:pl-6" : "")}>
              <p className="text-[40px] font-semibold leading-none tracking-[-0.04em] text-ink tabular-nums">{f.n}{f.suffix}</p>
              <p className="mt-3 text-[14.5px] leading-snug text-muted">{f.label}</p>
            </li>
          ))}
        </ul>
        <div className="mt-10 overflow-x-auto">
          <table className="w-full min-w-[520px] border-t border-line text-left text-[15px]">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="py-4 pr-4 font-normal text-muted"><span className="sr-only">Question</span></th>
                <th scope="col" className="py-4 pr-4 font-medium text-ink">Lumi</th>
                <th scope="col" className="py-4 font-normal text-muted">A typical cloud note-taker</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map(([q, , other], k) => (
                <tr key={q} className="border-b border-line">
                  <th scope="row" className="py-4 pr-4 font-normal text-muted">{q}</th>
                  <td className="py-4 pr-4 text-ink">
                    <span className="flex items-center gap-2"><Check size={15} strokeWidth={2.2} className="shrink-0" />{LUMI[k]}</span>
                  </td>
                  <td className="py-4 text-muted">
                    <span className="flex items-center gap-2"><Minus size={15} className="shrink-0 opacity-50" />{other}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
