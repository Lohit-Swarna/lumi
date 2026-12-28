import { Globe, Square } from "lucide-react";
import type { ReactNode } from "react";
import { Avatar, PEOPLE } from "../components/Avatar";
import { Mascot, type MascotState } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { cn } from "../lib/cn";

/* One meeting with Lumi, told as a four-panel strip. */

function Panel({ time, title, caption, state, children, tint, delay }: {
  time: string;
  title: string;
  caption: string;
  state: MascotState;
  children: ReactNode;
  tint: string;
  delay: number;
}) {
  return (
    <Reveal as="li" delay={delay} className="sticker flex flex-col overflow-hidden">
      <div className={cn("relative flex h-[230px] flex-col justify-between border-b-2 border-ink p-4", tint)}>
        <span className="w-fit rounded-full border-2 border-ink bg-white px-2.5 py-0.5 text-[13px] font-bold tabular-nums">{time}</span>
        <div className="flex items-end gap-2">
          <Mascot size={78} state={state} className="lumi-small shrink-0" />
          <div className="min-w-0 flex-1">{children}</div>
        </div>
      </div>
      <div className="p-5">
        <h3 className="text-[21px] font-extrabold leading-tight tracking-[-0.02em] [font-stretch:115%]">{title}</h3>
        <p className="mt-2 text-[15.5px] leading-relaxed text-muted">{caption}</p>
      </div>
    </Reveal>
  );
}

function Bubble({ children, className, dark = false }: { children: ReactNode; className?: string; dark?: boolean }) {
  return (
    <div className={cn("rounded-2xl border-2 border-ink px-3 py-2 text-[13.5px] leading-snug", dark ? "bg-ink text-paper" : "bg-white", className)}>
      {children}
    </div>
  );
}

const MORE: [string, string][] = [
  ["Drafts docs and whiteboards", "\u201cLumi, draft a plan for the offsite.\u201d The doc takes shape from what was said."],
  ["Remembers what you decided", "Ask about last week's meeting and Lumi answers, showing where it heard it."],
  ["Describes the shared screen", "\u201cWhat's on the screen?\u201d It reads the slide or chart for you."],
  ["Translates as people talk", "Follow a call in another language, line by line."],
  ["Recap email, sent by you", "Opens a ready email in your own Gmail or Outlook. You press send."],
  ["Stops when anyone asks", "\u201cLumi, stop listening.\u201d It stops at once, says so and leaves."],
];

export function Story() {
  return (
    <section id="story" aria-labelledby="story-title" className="py-20 sm:py-28">
      <div className="page">
        <Reveal className="max-w-[760px]">
          <h2 id="story-title" className="text-title text-ink text-balance">
            Here's a meeting with Lumi in it.
          </h2>
          <p className="mt-5 text-[19px] leading-relaxed text-muted">
            Install it like any app and sign in with Google or GitHub. Then it waits until your next call.
          </p>
        </Reveal>

        <ol className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          <Panel delay={0} time="10:00" title="It asks first." caption="Say yes and it joins as a participant called Lumi. Say no and it stays out." state="asking" tint="bg-lilac">
            <Bubble>
              <b className="font-bold">Hey, can I join in?</b>
              <span className="mt-2 flex gap-1.5">
                <span className="rounded-full border-2 border-ink bg-sun px-2.5 py-0.5 text-[12px] font-bold">Join</span>
                <span className="rounded-full border-2 border-ink px-2 py-0.5 text-[12px] font-semibold">Not now</span>
              </span>
            </Bubble>
          </Panel>

          <Panel delay={0.06} time="10:12" title="It writes it all down." caption="Decisions and action items, with who and when, appear while people talk." state="listening" tint="bg-[#fff1b8]">
            <Bubble className="space-y-1.5">
              <span className="block text-[12px] font-bold uppercase text-muted">Decided</span>
              <span className="block">Launch moves to the 14th</span>
              <span className="flex items-center gap-1.5">
                <Square size={12} strokeWidth={2.5} /> <span><b>Dev</b> fixes sign-up · Tue</span>
              </span>
            </Bubble>
          </Panel>

          <Panel delay={0.12} time="10:31" title="It answers when asked." caption="Say “Hey Lumi” and ask. The answer lands in the chat, with where it came from." state="speaking" tint="bg-[#d9f2e4]">
            <div className="space-y-1.5">
              <div className="flex items-center justify-end gap-1.5">
                <Bubble dark>How many fit in the hall?</Bubble>
                <Avatar initials={PEOPLE[0]!.initials} hue={PEOPLE[0]!.hue} size={26} />
              </div>
              <Bubble>
                120 people.
                <span className="mt-0.5 flex items-center gap-1 text-[11.5px] text-muted">
                  <Globe size={11} strokeWidth={2} /> venue website
                </span>
              </Bubble>
            </div>
          </Panel>

          <Panel delay={0.18} time="10:58" title="It wraps up." caption="Before anyone leaves, the recap is in the chat. The full notes wait on your computer." state="idle" tint="bg-[#ffd9cc]">
            <Bubble>
              <b className="font-bold">Recap</b>
              <span className="mt-1 block text-muted">3 decisions · 4 action items · all with owners</span>
            </Bubble>
          </Panel>
        </ol>

        <Reveal className="mt-20">
          <h3 className="text-[26px] font-extrabold tracking-[-0.02em] [font-stretch:115%]">It can do a few more things.</h3>
          <ul className="mt-6 grid border-t-2 border-ink sm:grid-cols-2 lg:grid-cols-3">
            {MORE.map(([t, d]) => (
              <li key={t} className="border-b-2 border-ink/15 py-5 pr-8">
                <p className="text-[17px] font-bold">{t}</p>
                <p className="mt-1 text-[15.5px] leading-relaxed text-muted">{d}</p>
              </li>
            ))}
          </ul>
        </Reveal>
      </div>
    </section>
  );
}
