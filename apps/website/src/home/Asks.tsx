import { ArrowRight } from "lucide-react";
import { link } from "../lib/page";

const ASKS: [say: string, then: string][] = [
  ["what did we decide last week?", "Looks through your past calls and shows where it was said, with the time."],
  ["put this on a whiteboard.", "Sorts what people just said into notes on a board everyone can see."],
  ["what's on the screen?", "Reads the slide or page someone is sharing and sums it up."],
  ["translate for me.", "Writes down what's said in your language as people speak."],
  ["draft a plan for the offsite.", "Turns the conversation into a short doc you can edit."],
  ["send the recap.", "Sends the decisions and to-dos to everyone who was there."],
  ["stop listening.", "Stops at once, says so in the chat, and leaves. Anyone in the call can say it."],
];

/** Things people say to Lumi in a call, written out like a list on a notepad. */
export function Asks() {
  return (
    <section aria-labelledby="asks-title" className="border-y border-line bg-[var(--well)] px-5 py-24 sm:py-32">
      <div className="mx-auto grid max-w-[1120px] gap-14 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
        <div>
          <h2 id="asks-title" className="text-title text-ink">
            Say <em>“Hey Lumi”</em> and ask.
          </h2>
          <p className="mt-5 max-w-[26rem] text-[17px] leading-relaxed text-muted">
            No buttons to find mid-call. You talk to Lumi the way you'd ask a colleague, or type @Lumi in the meeting chat.
          </p>
          <a href={link("use-cases")} className="mt-8 inline-flex items-center gap-2 text-[16px] font-medium text-ink underline decoration-[var(--mm-mark-strong)] decoration-2 underline-offset-[6px] hover:decoration-violet-brand">
            See what else it can do <ArrowRight size={16} />
          </a>
        </div>
        <ul className="divide-y divide-line border-y border-line">
          {ASKS.map(([say, then]) => (
            <li key={say} className="grid gap-1 py-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] sm:gap-8">
              <p className="text-[18px] font-medium leading-snug text-ink">
                <span className="text-muted">Hey Lumi,</span> {say}
              </p>
              <p className="text-[15.5px] leading-relaxed text-muted">{then}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
