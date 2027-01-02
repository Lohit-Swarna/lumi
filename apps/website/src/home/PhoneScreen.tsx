import { ArrowLeft, CheckCircle2, FileText, Lightbulb, ListChecks, ScrollText, Sparkles } from "lucide-react";

const PEOPLE = [
  ["PR", "Priya Raman", "#4a8bd6"],
  ["SO", "Sam Okafor", "#d65a8a"],
  ["LF", "Lena Fischer", "#9b7bf0"],
  ["DA", "Diego Alvarez", "#4fae84"],
] as const;

/**
 * The phone page for the Spring launch review, drawn in code from the same layout as Lumi's phone view
 * so it matches the sample meeting used everywhere else on the site.
 */
export function PhoneScreen() {
  return (
    <div role="img" aria-label="Lumi's phone view of the Spring launch review: the summary, key points and the three decisions." className="bg-[var(--panel)] pb-6 pt-11 text-[12.5px] text-ink">
      <div className="flex items-center gap-3 px-4">
        <ArrowLeft size={16} />
        <span className="text-[14px] font-medium">Spring launch review</span>
      </div>
      <div className="mt-3 flex gap-1.5 overflow-hidden px-3">
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-paper"><Sparkles size={12} /> Summary</span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-fx/[0.06] px-3 py-1.5 text-[12px] text-muted"><ListChecks size={12} /> Actions 4</span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-fx/[0.06] px-3 py-1.5 text-[12px] text-muted"><ScrollText size={12} /> Transcript</span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-fx/[0.06] px-3 py-1.5 text-[12px] text-muted"><FileText size={12} /> Docs</span>
      </div>
      <div className="mt-3 border-t border-fx/10 px-4 pt-4">
        <p className="flex items-center gap-1.5 text-[11.5px] text-muted"><Sparkles size={12} className="text-violet-brand" /> Notes written by Lumi</p>
        <p className="mt-1 text-[19px] font-bold tracking-[-0.02em]">Spring launch review</p>
        <p className="mt-0.5 text-[11.5px] text-muted">Jan 1 · Google Meet · 8:15 AM · 47 min · 4 people</p>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {PEOPLE.map(([i, n, c]) => (
            <span key={n} className="inline-flex items-center gap-1.5 rounded-full bg-fx/[0.06] py-0.5 pl-0.5 pr-2 text-[11px] text-muted">
              <span className="flex size-[18px] items-center justify-center rounded-full text-[8.5px] font-semibold text-white" style={{ background: c }}>{i}</span>
              {n}
            </span>
          ))}
        </div>
        <p className="mt-3.5 text-[13px] leading-[1.55]">
          The launch moves from the 7th to the 14th, because the printed catalog arrives late. It stays an in-person evening at Riverside Hall with a livestream.
        </p>
      </div>
      <div className="mt-4 border-t border-fx/10 px-4 pt-4">
        <p className="flex items-center gap-1.5 text-[13px] font-medium"><Lightbulb size={14} className="text-muted" /> Key points <span className="text-muted">3</span></p>
        <ul className="mt-2 space-y-1.5 text-[12.5px] leading-snug text-ink/90">
          <li className="flex gap-2"><span className="mt-[6px] size-1 shrink-0 rounded-full bg-fx/40" />The early-access list gets invites a week before everyone else.</li>
          <li className="flex gap-2"><span className="mt-[6px] size-1 shrink-0 rounded-full bg-fx/40" />The hall seats 120, and the rest watch the livestream.</li>
          <li className="flex gap-2"><span className="mt-[6px] size-1 shrink-0 rounded-full bg-fx/40" />Northwind wants the same product photos for its stores.</li>
        </ul>
      </div>
      <div className="mt-4 border-t border-fx/10 px-4 pt-4">
        <p className="flex items-center gap-1.5 text-[13px] font-medium"><CheckCircle2 size={14} className="text-muted" /> Decisions <span className="text-muted">3</span></p>
        <ul className="mt-2 space-y-1.5 text-[12.5px] leading-snug">
          {["The launch moves to the 14th.", "Riverside Hall, with a livestream.", "Early-access invites go out first."].map((d) => (
            <li key={d} className="flex items-start gap-2"><CheckCircle2 size={13} className="mt-[2px] shrink-0 text-mint" /><span className="lumi-mark">{d}</span></li>
          ))}
        </ul>
      </div>
    </div>
  );
}
