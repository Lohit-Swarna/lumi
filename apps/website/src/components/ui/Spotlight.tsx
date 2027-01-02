import { useRef, type ReactNode } from "react";
import { cn } from "../../lib/cn";

/** A glass card that lifts on hover, with a soft light that follows the pointer. */
export function Spotlight({ children, className, as: Tag = "div" }: { children: ReactNode; className?: string; as?: "div" | "li" | "article" }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--sx", `${e.clientX - r.left}px`);
    el.style.setProperty("--sy", `${e.clientY - r.top}px`);
  };
  return (
    <Tag
      ref={ref as never}
      onPointerMove={move}
      className={cn(
        "spotlight-card glass group relative overflow-hidden transition-[transform,box-shadow] duration-300 ease-[var(--mm-ease)] hover:-translate-y-1 hover:shadow-[0_1px_0_var(--glass-hi)_inset,0_40px_80px_-40px_rgba(70,40,160,0.45)]",
        className,
      )}
    >
      {children}
    </Tag>
  );
}
