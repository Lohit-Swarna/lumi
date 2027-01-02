import { Check, ArrowRight } from "lucide-react";
import { link } from "../lib/page";

const STAYS = [
  "What people say, written down as they speak",
  "Your notes, to-dos and summaries",
  "Your calendar, if you connect it",
  "The sound of the call, which is never saved at all",
];
const LEAVES = [
  "A web search, only after you say yes, and only the search words",
  "A recap you choose to send to people",
  "Notes you choose to share with another app",
];

/** Where the words of a meeting go, as two short lists instead of a promise. */
export function PrivacyLedger() {
  return (
    <section aria-labelledby="privacy-title" className="px-5 py-28 sm:py-36">
      <div className="mx-auto max-w-[1120px]">
        <h2 id="privacy-title" className="max-w-[20ch] text-title text-ink">
          Your meetings stay on <em>your computer.</em>
        </h2>
        <div className="mt-14 grid gap-px overflow-hidden rounded-xl border border-line bg-[var(--line)] md:grid-cols-2">
          <div className="bg-[var(--card-bg)] p-7 sm:p-9">
            <h3 className="text-[19px] text-ink">Stays on your computer</h3>
            <ul className="mt-5 space-y-3.5">
              {STAYS.map((t) => (
                <li key={t} className="flex gap-3 text-[16px] leading-relaxed text-ink/90">
                  <Check size={18} strokeWidth={2.2} className="mt-1 shrink-0 text-mint light:text-[var(--mm-green)]" aria-hidden />
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-[var(--card-bg)] p-7 sm:p-9">
            <h3 className="text-[19px] text-ink">Leaves only when you say so</h3>
            <ul className="mt-5 space-y-3.5">
              {LEAVES.map((t) => (
                <li key={t} className="flex gap-3 text-[16px] leading-relaxed text-ink/90">
                  <ArrowRight size={18} strokeWidth={2} className="mt-1 shrink-0 text-muted" aria-hidden />
                  {t}
                </li>
              ))}
            </ul>
            <p className="mt-6 text-[14.5px] leading-relaxed text-muted">Lumi is open source, so anyone can check that this is true.</p>
          </div>
        </div>
        <a href={link("privacy")} className="mt-8 inline-flex items-center gap-2 text-[16px] font-medium text-ink underline decoration-[var(--mm-mark-strong)] decoration-2 underline-offset-[6px] hover:decoration-violet-brand">
          How Lumi keeps things private <ArrowRight size={16} />
        </a>
      </div>
    </section>
  );
}
