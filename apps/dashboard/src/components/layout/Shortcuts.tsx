import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Dialog, DialogContent } from "../ui/dialog";
import { Kbd, modKey } from "../ui/kbd";

/** "g" then a letter jumps to a page, like a lot of keyboard-first apps. */
export const GO_TO: { key: string; to: string; label: string }[] = [
  { key: "h", to: "/", label: "Home" },
  { key: "m", to: "/meetings", label: "Meetings" },
  { key: "a", to: "/ask", label: "Ask Lumi" },
  { key: "t", to: "/transcripts", label: "Transcripts" },
  { key: "s", to: "/settings", label: "Settings" },
];

const GROUPS: { title: string; rows: { keys: string[]; label: string }[] }[] = [
  {
    title: "Anywhere",
    rows: [
      { keys: [modKey, "K"], label: "Jump to a page, meeting or action" },
      { keys: ["/"], label: "Search every meeting" },
      { keys: ["?"], label: "Show these shortcuts" },
    ],
  },
  { title: "Go to", rows: GO_TO.map((g) => ({ keys: ["g", g.key.toUpperCase()], label: g.label })) },
  {
    title: "In a meeting",
    rows: [
      { keys: [modKey, "Enter"], label: "Save your notes" },
      { keys: ["Esc"], label: "Stop editing" },
    ],
  },
];

function typing(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

/** Global single-key shortcuts ("?", "/", "g" then a letter) and the sheet that lists them. */
export function KeyboardShortcuts({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const nav = useNavigate();
  const [pendingG, setPendingG] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const h = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      if (e.key === "?") {
        e.preventDefault();
        onOpenChange(true);
        return;
      }
      if (e.key === "/") {
        const box = document.querySelector<HTMLInputElement>('input[aria-label="Search meetings"]');
        if (box && box.offsetParent !== null) {
          e.preventDefault();
          box.focus();
        }
        return;
      }
      if (pendingG) {
        const hit = GO_TO.find((g) => g.key === e.key.toLowerCase());
        setPendingG(false);
        if (hit) {
          e.preventDefault();
          nav(hit.to);
        }
        return;
      }
      if (e.key === "g") {
        setPendingG(true);
        timer = setTimeout(() => setPendingG(false), 1200);
      }
    };
    window.addEventListener("keydown", h);
    return () => {
      window.removeEventListener("keydown", h);
      if (timer) clearTimeout(timer);
    };
  }, [pendingG, nav, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Keyboard shortcuts" description="Lumi works without the mouse too." className="max-w-[460px]">
        <div className="space-y-5 pb-3">
          {GROUPS.map((g) => (
            <section key={g.title}>
              <h3 className="mb-1.5 text-[12px] font-medium text-faint">{g.title}</h3>
              <ul className="divide-y divide-line">
                {g.rows.map((r) => (
                  <li key={r.label} className="flex items-center justify-between gap-4 py-2 text-[13px]">
                    <span className="text-fg">{r.label}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {r.keys.map((k, i) => (
                        <span key={i} className="flex items-center gap-1">
                          {i > 0 && g.title === "Go to" && <span className="text-[11px] text-faint">then</span>}
                          <Kbd>{k}</Kbd>
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
