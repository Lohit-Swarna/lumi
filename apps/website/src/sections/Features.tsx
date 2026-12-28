import { Globe, Languages, Mail, MicOff, MonitorSmartphone, Search, Square } from "lucide-react";
import type { ReactNode } from "react";
import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { cn } from "../lib/cn";

function Card({ title, body, children, className, delay = 0 }: { title: string; body: string; children?: ReactNode; className?: string; delay?: number }) {
  return (
    <Reveal delay={delay} className={cn("card flex flex-col overflow-hidden", className)}>
      {children && <div className="feature-visual relative flex min-h-[190px] flex-1 items-center justify-center border-b border-line p-6">{children}</div>}
      <div className="p-6 sm:p-7">
        <h3 className="text-[17px] font-semibold tracking-[-0.01em] text-fg">{title}</h3>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">{body}</p>
      </div>
    </Reveal>
  );
}

function NotesVisual() {
  return (
    <div className="w-full max-w-[460px] space-y-2.5 text-left">
      <div className="rounded-lg border border-line bg-surface-1 p-3.5">
        <p className="eyebrow">Decided</p>
        <p className="mt-1.5 text-[13.5px] text-fg">Launch moves to the 14th so QA gets a full week</p>
      </div>
      <div className="rounded-lg border border-line bg-surface-1 p-3.5">
        <p className="eyebrow">Action items</p>
        {[
          ["Dev", "fixes the sign-up bug", "Tue"],
          ["Ana", "updates the launch post", "Thu"],
        ].map(([who, what, when]) => (
          <p key={who} className="mt-1.5 flex items-center gap-2 text-[13.5px] text-fg">
            <Square size={13} strokeWidth={1.75} className="text-violet" />
            <span>
              <b className="font-medium">{who}</b> {what} <span className="text-faint">· {when}</span>
            </span>
          </p>
        ))}
      </div>
    </div>
  );
}

function AskVisual() {
  return (
    <div className="w-full max-w-[300px] space-y-2 text-left">
      <p className="ml-auto w-fit rounded-lg rounded-br-sm bg-violet-strong px-3 py-2 text-[13px] text-white">Hey Lumi, what's the venue's capacity?</p>
      <div className="flex items-end gap-2">
        <Mascot size={26} glow={false} className="lumi-small" />
        <div className="rounded-lg rounded-bl-sm border border-line bg-surface-1 px-3 py-2 text-[13px] text-fg">
          It seats 120 people.
          <span className="mt-1 flex items-center gap-1 text-[11.5px] text-faint">
            <Globe size={11} strokeWidth={1.75} /> venue website
          </span>
        </div>
      </div>
    </div>
  );
}

function RecapVisual() {
  return (
    <div className="w-full max-w-[300px] rounded-lg border border-line bg-surface-1 p-4 text-left">
      <p className="text-[13px] font-medium text-fg">Recap · Design review</p>
      <ul className="mt-2 space-y-1 text-[12.5px] text-muted">
        <li>· New onboarding flow approved</li>
        <li>· Icons need one more pass</li>
        <li>· 3 action items, all with owners</li>
      </ul>
      <p className="mt-3 text-[11.5px] text-faint">Shared in the chat at 10:58</p>
    </div>
  );
}

function BoardVisual() {
  const notes = [
    ["Lisbon", "rotate-[-3deg] bg-[#f5c26b]/25"],
    ["Porto", "rotate-[2deg] bg-[#7aa2f7]/25"],
    ["Book by Friday?", "rotate-[-1deg] bg-[#a78bfa]/25"],
  ];
  return (
    <div className="flex flex-wrap justify-center gap-2.5">
      {notes.map(([t, c]) => (
        <span key={t} className={cn("rounded-md border border-line px-3 py-2.5 text-[13px] text-fg shadow-sm", c)}>
          {t}
        </span>
      ))}
    </div>
  );
}

function MemoryVisual() {
  return (
    <div className="w-full max-w-[300px] text-left">
      <div className="flex items-center gap-2 rounded-lg border border-line bg-surface-1 px-3 py-2.5 text-[13px] text-muted">
        <Search size={14} strokeWidth={1.75} /> What did we decide about pricing?
      </div>
      <p className="mt-2.5 rounded-lg border border-line bg-surface-1 px-3 py-2.5 text-[13px] leading-relaxed text-fg">
        Keep the free plan, add a team plan in March.
        <span className="mt-1 block text-[11.5px] text-faint">Heard in Pricing sync, Dec 12</span>
      </p>
    </div>
  );
}

const MORE = [
  { icon: MonitorSmartphone, title: "Describes the shared screen", body: "\u201cLumi, what's on the screen?\u201d It reads the slide or chart for you." },
  { icon: Languages, title: "Live translation", body: "Follow a call in another language, line by line." },
  { icon: Mail, title: "Recap email, from you", body: "Opens a ready email in your own Gmail or Outlook. You press send." },
  { icon: MicOff, title: "\u201cLumi, stop listening\u201d", body: "Anyone in the call can say it. Lumi stops at once and leaves." },
];

export function Features() {
  return (
    <Section id="features" className="border-t border-line">
      <SectionHeader id="features" eyebrow="What Lumi does" title="Everything you'd want from a great note-taker.">
        Lumi joins your call as its own participant, so you can stop typing and actually talk.
      </SectionHeader>

      <div className="mt-14 grid gap-4 md:grid-cols-3">
        <Card
          className="md:col-span-2"
          title="Notes that write themselves"
          body="Decisions and action items, with who and when, appear as people talk. Change anything and Lumi keeps your edits."
        >
          <NotesVisual />
        </Card>
        <Card delay={0.05} title="Ask it, mid-call" body="Say “Hey Lumi” and ask. It answers in the meeting chat with sources, and asks you before it looks anything up online.">
          <AskVisual />
        </Card>
        <Card delay={0.05} title="A recap before anyone leaves" body="Say “Lumi, share a recap” and the notes so far land in the chat while everyone's still there.">
          <RecapVisual />
        </Card>
        <Card delay={0.1} title="Docs and whiteboards, live" body="“Lumi, draft a plan for the offsite.” The doc takes shape from what was said. Ask for a whiteboard and ideas land on sticky notes.">
          <BoardVisual />
        </Card>
        <Card delay={0.15} title="Remembers what you decided" body="Ask about any past meeting and Lumi answers from your notes, showing where it heard it.">
          <MemoryVisual />
        </Card>
      </div>

      <Reveal className="card mt-4 grid divide-y divide-line sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        {MORE.map((f) => (
          <div key={f.title} className="p-6">
            <f.icon size={18} strokeWidth={1.75} className="text-violet" />
            <h3 className="mt-4 text-[15px] font-semibold text-fg">{f.title}</h3>
            <p className="mt-1.5 text-[14px] leading-relaxed text-muted">{f.body}</p>
          </div>
        ))}
      </Reveal>
    </Section>
  );
}
