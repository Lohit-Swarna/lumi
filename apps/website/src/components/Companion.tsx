import { X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useState } from "react";
import { useReducedMotion } from "../lib/useReducedMotion";
import { Mascot, type MascotState } from "./Mascot";

/*
 * Lumi lives at the edge of this page the way it lives at the edge of your screen: it stays tucked in the
 * corner while you scroll and says one line about the part you're reading. It hides where a big Lumi is
 * already on screen (the top and the end), and it can be closed for the rest of the visit.
 */
const LINES: Record<string, { say: string; state: MascotState }> = {
  how: { say: "That's me at 10:00!", state: "asking" },
  "use-cases": { say: "Just say “Hey Lumi”.", state: "listening" },
  permissions: { say: "You're the boss here.", state: "idle" },
  demo: { say: "Press Play. I'm ready.", state: "listening" },
  privacy: { say: "What you say stays with you.", state: "idle" },
  download: { say: "Almost ready for your computer.", state: "thinking" },
  faq: { say: "Ask me anything.", state: "speaking" },
};
const HIDE = new Set(["top", "cta"]);
const KEY = "lumi-companion-closed";

export function Companion() {
  const reduced = useReducedMotion();
  const [section, setSection] = useState<string>("top");
  const [talking, setTalking] = useState(false);
  // on phones Lumi stays small and quiet, so it never sits on top of what you're reading
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(min-width: 768px)").matches);
  useEffect(() => {
    const mq = window.matchMedia?.("(min-width: 768px)");
    if (!mq) return;
    const on = () => setWide(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const [closed, setClosed] = useState(() => {
    try {
      return sessionStorage.getItem(KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (closed || !("IntersectionObserver" in window)) return;
    const ids = ["top", ...Object.keys(LINES), "cta"];
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setSection(e.target.id);
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [closed]);

  // say the section's line for a few seconds each time a new section comes into view
  useEffect(() => {
    if (!LINES[section] || !wide) return;
    setTalking(true);
    const t = window.setTimeout(() => setTalking(false), 3800);
    return () => window.clearTimeout(t);
  }, [section, wide]);

  if (closed) return null;
  const line = LINES[section];
  const show = !HIDE.has(section) && Boolean(line);

  return (
    <AnimatePresence>
      {show && line && (
        <m.aside
          aria-label="Lumi"
          initial={reduced ? false : { x: 120, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={reduced ? undefined : { x: 120, opacity: 0, transition: { duration: 0.25 } }}
          transition={{ type: "spring", stiffness: 260, damping: 24 }}
          className="fixed bottom-4 right-3 z-30 flex items-end gap-2 sm:bottom-6 sm:right-5"
        >
          <AnimatePresence>
            {talking && (
              <m.p
                key={section}
                initial={reduced ? false : { opacity: 0, y: 6, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, transition: { duration: 0.15 } }}
                className="mb-10 max-w-[200px] rounded-2xl border border-line bg-white px-3.5 py-2.5 text-[14.5px] leading-snug shadow-[0_18px_40px_-24px_rgba(17,16,20,0.45)]"
                role="status"
              >
                {line.say}
              </m.p>
            )}
          </AnimatePresence>
          <div className="group relative">
            <button
              type="button"
              onClick={() => setTalking((v) => !v)}
              aria-label="Lumi says hello"
              className="block transition-transform hover:-translate-y-1"
            >
              <Mascot size={wide ? 52 : 40} state={line.state} />
            </button>
            <button
              type="button"
              onClick={() => {
                setClosed(true);
                try {
                  sessionStorage.setItem(KEY, "1");
                } catch {
                  /* private mode */
                }
              }}
              aria-label="Hide Lumi"
              className="absolute -top-1 -left-2 hidden h-6 w-6 items-center justify-center rounded-full border border-line bg-white group-hover:flex group-focus-within:flex"
            >
              <X size={12} strokeWidth={3} />
            </button>
          </div>
        </m.aside>
      )}
    </AnimatePresence>
  );
}
