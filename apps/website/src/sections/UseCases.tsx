import { FileText, Languages, Mail, MonitorUp, History, Hand } from "lucide-react";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { gridCell } from "../lib/gridCell";
import { Section, SectionHeader } from "../components/ui/Section";
import { cn } from "../lib/cn";

/** True once the element has scrolled into view (and stays true). */
function useSeen<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, seen] as const;
}

/* The whiteboard Lumi opens on your screen. Notes arrive one by one, the way they come up in the call. */
const NOTES: { text: string; x: number; y: number; tone?: string; who?: string }[] = [
  { text: "Team offsite in May", x: 36, y: 40, tone: "#2a2442", who: "Priya" },
  { text: "Lisbon or Porto?", x: 7, y: 9, who: "Sam" },
  { text: "Budget for 40 people", x: 64, y: 12, tone: "#33291b", who: "Lena" },
  { text: "Book the venue by Friday", x: 8, y: 72, tone: "#1c3027", who: "Sam owns it" },
  { text: "Workshop on day two", x: 62, y: 74, who: "Priya" },
];
const LINKS: [number, number][] = [
  [1, 0],
  [2, 0],
  [0, 3],
  [0, 4],
];

function Whiteboard() {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const c = (i: number) => ({ x: NOTES[i]!.x + 11, y: NOTES[i]!.y + 7 });
  return (
    <div ref={ref} className={cn("flex h-full min-h-[420px] flex-col bg-[#0e0d14]", seen && "wb-on")}>
      <div className="flex h-11 items-center gap-3 border-b border-line px-4 text-[13.5px]">
        <span className="flex gap-1.5" aria-hidden>
          <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
        </span>
        <span className="font-medium">Whiteboard</span>
        <span className="hidden text-muted sm:inline">Offsite planning</span>
        <span className="ml-auto flex items-center gap-1.5 text-muted">
          <span className="h-[7px] w-[7px] rounded-full bg-[#e5484d]" aria-hidden />
          <span>
            Live<span className="hidden sm:inline"> in the call</span>
          </span>
        </span>
      </div>
      <div
        className="relative flex-1 overflow-hidden"
        style={{ backgroundImage: "radial-gradient(rgba(255,255,255,0.09) 1px, transparent 1px)", backgroundSize: "20px 20px" }}
      >
        <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {LINKS.map(([a, b], i) => (
            <line
              key={i}
              className="wb-line"
              x1={c(a).x}
              y1={c(a).y}
              x2={c(b).x}
              y2={c(b).y}
              stroke="rgba(214,204,255,0.35)"
              strokeWidth="0.35"
              vectorEffect="non-scaling-stroke"
              style={{ transitionDelay: `${700 + i * 350}ms` }}
            />
          ))}
        </svg>
        <ul aria-label="Notes on the whiteboard">
          {NOTES.map((n, i) => (
            <li
              key={n.text}
              className="wb-note absolute max-w-[42%] rounded-xl border border-white/10 px-3 py-2 text-[13.5px] font-medium leading-snug shadow-[0_16px_40px_-18px_rgba(0,0,0,0.9)] sm:text-[14.5px]"
              style={{ left: `${n.x}%`, top: `${n.y}%`, background: n.tone ?? "#1a1922", transitionDelay: `${300 + i * 420}ms` }}
            >
              {n.text}
              {n.who && <span className="mt-0.5 block text-[11.5px] font-normal text-muted">{n.who}</span>}
            </li>
          ))}
        </ul>
        <div className="glass absolute bottom-3 right-3 flex items-center gap-2 rounded-full py-1 pl-1.5 pr-3 text-[12.5px] text-muted">
          <Mascot size={16} state="listening" /> Lumi is adding notes
        </div>
      </div>
    </div>
  );
}

const ASKS: { say: string; does: string; icon: ComponentType<{ size?: number; strokeWidth?: number }> }[] = [
  { say: "Hey Lumi, what did we decide last week?", does: "It looks back through your earlier meetings and answers, showing where it heard it.", icon: History },
  { say: "Hey Lumi, what's on the screen?", does: "It reads the slide or chart someone is sharing and sums it up.", icon: MonitorUp },
  { say: "Hey Lumi, draft a plan for the offsite.", does: "A doc opens and takes shape from what was said. You edit it like any doc.", icon: FileText },
  { say: "Hey Lumi, translate for me.", does: "Follow a call in another language, line by line, on your screen.", icon: Languages },
  { say: "Hey Lumi, send the recap.", does: "A ready email opens in your own Gmail or Outlook. You read it and press send.", icon: Mail },
  { say: "Lumi, stop listening.", does: "Anyone in the call can say it. Lumi stops at once, says so and leaves.", icon: Hand },
];

export function UseCases() {
  return (
    <Section id="use-cases">
      <SectionHeader id="use-cases" eyebrow="Hey Lumi" title={<>Ask out loud. <em>It shows up on your screen.</em></>}>
        Say “Hey Lumi” in the call and ask for what you need. Lumi does it right there, for everyone in the meeting to see.
      </SectionHeader>

      <div className="grid border-t border-line lg:grid-cols-[0.82fr_1.18fr]">
        <Reveal className="flex flex-col justify-between gap-10 border-b border-line p-5 sm:p-10 lg:border-b-0 lg:border-r">
          <div>
            <p className="text-[14px] text-muted">Whiteboard</p>
            <h3 className="serif mt-4 text-[clamp(2.4rem,1.5rem+2.4vw,3.9rem)] leading-[1]">“Hey Lumi, start a whiteboard.”</h3>
            <p className="mt-6 max-w-[440px] text-[17px] leading-relaxed text-muted">
              A whiteboard opens on your screen and fills in as people talk. Ideas become notes, related ones get linked, and
              who said what stays with each one. When the call ends, the board is saved with the meeting.
            </p>
          </div>
          <p className="text-[14.5px] text-muted">Works in Google Meet, Microsoft Teams and Zoom.</p>
        </Reveal>
        <Reveal>
          <Whiteboard />
        </Reveal>
      </div>

      <ul className="grid border-t border-line sm:grid-cols-2 lg:grid-cols-3">
        {ASKS.map((a, i) => (
          <Reveal
            as="li"
            key={a.say}
            delay={(i % 3) * 0.05}
            className={cn("border-line group flex flex-col justify-between gap-6 sm:min-h-[230px] sm:gap-8 border-line p-5 transition-colors hover:bg-white/[0.03] sm:p-8", gridCell(i, ASKS.length))}
          >
            <a.icon size={22} strokeWidth={1.5} />
            <div>
              <h3 className="text-[20px] leading-snug tracking-[-0.02em]">“{a.say}”</h3>
              <p className="mt-2.5 text-[15.5px] leading-relaxed text-muted">{a.does}</p>
            </div>
          </Reveal>
        ))}
      </ul>
    </Section>
  );
}
