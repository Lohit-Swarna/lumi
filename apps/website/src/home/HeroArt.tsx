import { Check, Video } from "lucide-react";
import { m, useMotionValue, useScroll, useSpring, useTransform, type MotionValue } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Mascot } from "../components/Mascot";
import { WindowFrame } from "../components/ui/Frames";
import { cn } from "../lib/cn";
import { useReducedMotion } from "../lib/useReducedMotion";

/*
 * The picture beside the headline. Four layers at different depths: a painted card at the back, the real
 * meeting page in a window, Lumi's join prompt in front, and a live note being written. They tilt a little
 * with the pointer and drift apart as you scroll. Still when reduced motion is on.
 */

const FULL = 600;
const spring = { stiffness: 120, damping: 20, mass: 0.6 };

function useDepth(px: MotionValue<number>, py: MotionValue<number>, scroll: MotionValue<number>, depth: number) {
  const x = useTransform(px, (v) => v * depth * 18);
  const y = useTransform([py, scroll] as const, ([v, s]: number[]) => (v ?? 0) * depth * 14 - (s ?? 0) * depth * 90);
  return { x, y };
}

const LINES = [
  { t: "Book Riverside Hall", who: "Sam · Fri" },
  { t: "Send the early-access invites", who: "Priya · Jan 20" },
  { t: "Finish the catalog cover", who: "Lena · Jan 17" },
];

const DECIDED = [
  "The launch moves to the 14th.",
  "Riverside Hall, with a livestream.",
  "Early-access invites go out first.",
];

/** The meeting page, drawn in code at a size you can read, with the decisions being marked one by one. */
function MeetingPage({ reduced }: { reduced: boolean }) {
  const [n, setN] = useState(reduced ? DECIDED.length : 0);
  useEffect(() => {
    if (reduced) return;
    const t = window.setTimeout(() => setN((v) => (v >= DECIDED.length + 3 ? 0 : v + 1)), n === 0 ? 1200 : 1100);
    return () => window.clearTimeout(t);
  }, [n, reduced]);
  return (
    <div role="img" aria-label="Lumi's page for the Spring launch review: a short summary, then the three decisions highlighted in yellow." className="bg-[var(--panel)] px-6 pb-7 pt-5 text-ink">
      <p className="flex items-center gap-1 text-[12px] text-muted">‹ Meetings</p>
      <div className="mt-2.5 flex items-center gap-2.5">
        <span className="flex size-9 items-center justify-center rounded-lg border border-fx/10 bg-fx/[0.04] text-muted"><Video size={16} strokeWidth={1.7} /></span>
        <div>
          <p className="flex items-center gap-2 text-[20px] font-bold tracking-[-0.025em]">
            Spring launch review
            <span className="rounded-md bg-fx/[0.06] px-1.5 py-0.5 text-[11px] font-medium text-muted">Ended</span>
          </p>
          <p className="text-[12px] text-muted">Google Meet · Jan 1, 8:15 AM · 47 min · 4 people</p>
        </div>
      </div>
      <div className="mt-4 rounded-xl border border-fx/10 bg-fx/[0.02] p-4">
        <p className="text-[12px] text-muted">In short</p>
        <p className="mt-1 text-[14.5px] leading-[1.55]">
          The launch moves to the 14th, because the printed catalog arrives late. It stays an in-person evening at Riverside Hall, with a livestream for everyone who can't come.
        </p>
        <p className="mt-3.5 text-[12px] text-muted">Decided</p>
        <ul className="mt-1.5 space-y-1.5">
          {DECIDED.map((d, i) => (
            <li key={d} className="flex items-start gap-2 text-[14px] leading-snug">
              <Check size={14} strokeWidth={2.5} className={cn("mt-[3px] shrink-0 text-violet-brand transition-opacity duration-300", i < n ? "opacity-100" : "opacity-30")} />
              <span className={cn("hl-sweep", i < n && "on")}>{d}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** A note that writes itself, one line at a time, then starts over. */
function LiveNote({ reduced }: { reduced: boolean }) {
  const [n, setN] = useState(reduced ? LINES.length : 0);
  useEffect(() => {
    if (reduced) return;
    const t = window.setTimeout(() => setN((v) => (v >= LINES.length + 2 ? 0 : v + 1)), n === 0 ? 900 : 1500);
    return () => window.clearTimeout(t);
  }, [n, reduced]);
  return (
    <div className="float-card w-[250px] rounded-2xl p-4">
      <div className="flex items-center gap-2 text-[12.5px] text-muted">
        <span className="relative flex size-2">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#e5484d] opacity-60 motion-reduce:hidden" />
          <span className="relative inline-flex size-2 rounded-full bg-[#e5484d]" />
        </span>
        Lumi is writing
      </div>
      <p className="mt-3 text-[12px] font-medium text-muted">To-dos so far</p>
      <ul className="mt-1.5 space-y-2">
        {LINES.map((l, i) => (
          <li key={l.t} className={cn("flex items-start gap-2 text-[13.5px] leading-snug text-ink transition-all duration-500", i < n ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0")}>
            <span className="mt-[2px] size-3.5 shrink-0 rounded-[4px] border border-fx/25" />
            <span>
              {l.t}
              <span className="mt-0.5 block text-[11.5px] text-muted">{l.who}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Lumi's real "can I join?" prompt, drawn in code so it stays sharp and follows the theme. */
export function JoinPrompt({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <div className="float-card w-[300px] rounded-2xl p-4">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-fx/10 bg-fx/[0.04] px-2 py-1 text-[11.5px] text-ink">
            <Video size={13} strokeWidth={1.8} /> Google Meet
          </span>
          <span className="text-[11.5px] tabular-nums text-muted">30s</span>
        </div>
        <p className="mt-2.5 text-[16px] font-bold tracking-[-0.01em] text-ink">Hey, can I join in?</p>
        <p className="text-[13px] text-muted">Weekly launch sync</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <span className="rounded-lg bg-gradient-to-b from-[#8c76f5] to-[#6a4fe6] py-2 text-center text-[13px] font-semibold text-white shadow-[0_1px_0_rgba(255,255,255,0.35)_inset]">Join</span>
          <span className="rounded-lg border border-fx/10 bg-fx/[0.04] py-2 text-center text-[13px] font-medium text-ink">Not now</span>
        </div>
      </div>
      <Mascot size={46} />
    </div>
  );
}

function Waveform() {
  return (
    <span className="flex h-4 items-center gap-[3px]" aria-hidden>
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} className="wave-bar w-[3px] rounded-full bg-white" style={{ animationDelay: `${i * 0.12}s` }} />
      ))}
    </span>
  );
}

export function HeroArt() {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const px = useSpring(rawX, spring);
  const py = useSpring(rawY, spring);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });
  const scroll = useSpring(scrollYProgress, { stiffness: 90, damping: 24 });
  const still = useMotionValue(0);
  const s = reduced ? still : scroll;
  const rotX = useTransform(py, (v) => (reduced ? 0 : v * -5));
  const rotY = useTransform(px, (v) => (reduced ? 0 : v * 7));
  const back = useDepth(px, py, s, -0.6);
  const mid = useDepth(px, py, s, 0.35);
  const front = useDepth(px, py, s, 1);
  const top = useDepth(px, py, s, 1.4);

  // On narrow screens the whole picture is drawn at its full size and scaled down, so nothing overlaps.
  const box = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setK(Math.min(1, (e?.contentRect.width ?? FULL) / FULL)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (reduced) return;
    const onMove = (e: PointerEvent) => {
      rawX.set((e.clientX / window.innerWidth - 0.5) * 2);
      rawY.set((e.clientY / window.innerHeight - 0.5) * 2);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [reduced, rawX, rawY]);

  return (
    <div ref={box} className="relative mx-auto w-full max-w-[640px]" style={{ height: k < 1 ? FULL * k : undefined }}>
    <div ref={ref} className="relative [perspective:1600px]" style={k < 1 ? { width: FULL, transform: `scale(${k})`, transformOrigin: "top left" } : undefined}>
      <m.div style={{ rotateX: rotX, rotateY: rotY }} className="relative aspect-[1/1] [transform-style:preserve-3d]">
        {/* Painted card at the back */}
        <m.div style={back} className="art-card grain-soft absolute right-0 top-[6%] h-[70%] w-[84%] overflow-hidden rounded-[28px]">
          <svg viewBox="0 0 400 300" className="absolute inset-0 h-full w-full opacity-[0.22]" preserveAspectRatio="none" aria-hidden>
            {Array.from({ length: 12 }, (_, i) => (
              <path key={i} d={`M0 ${30 + i * 24} Q 100 ${20 + i * 24 + (i % 2 ? 10 : -10)} 200 ${30 + i * 24} T 400 ${30 + i * 24}`} stroke="white" strokeWidth="1" fill="none" />
            ))}
          </svg>
        </m.div>

        {/* The meeting page */}
        <m.div style={mid} className="absolute left-0 top-[15%] w-[84%]">
          <WindowFrame title="Lumi">
            <MeetingPage reduced={reduced} />
          </WindowFrame>
        </m.div>

        {/* The join prompt, top right */}
        <m.div style={front} className="absolute -right-[5%] top-0">
          <JoinPrompt />
        </m.div>

        {/* To-dos being written, bottom right */}
        <m.div style={top} className="absolute -right-[4%] bottom-[2%]">
          <LiveNote reduced={reduced} />
        </m.div>

        {/* Listening, bottom left */}
        <m.div style={top} className="absolute left-[4%] bottom-[4%]">
          <span className="inline-flex items-center gap-2.5 rounded-full bg-gradient-to-r from-[#6a4fe6] to-[#c2407e] py-2 pl-3 pr-4 text-[13px] font-semibold text-white shadow-[0_14px_30px_-10px_rgba(106,79,230,0.7)]">
            <Waveform />
            Listening to Weekly launch sync
          </span>
        </m.div>
      </m.div>
    </div>
    </div>
  );
}
