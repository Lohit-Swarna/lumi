import type { ReactNode } from "react";
import { cn } from "../lib/cn";

/** Lumi's speech bubble: a small floating panel with a tail pointing at the orb (to the right or below). */
export function Bubble({
  children,
  tail = "right",
  className,
}: {
  children: ReactNode;
  tail?: "right" | "bottom" | "none";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative rounded-lg border border-line-strong bg-surface-1 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.5)] light:shadow-[0_12px_32px_-14px_rgba(23,22,27,0.25)]",
        className,
      )}
    >
      {children}
      {tail !== "none" && (
        <span
          aria-hidden
          className={cn(
            "absolute h-2.5 w-2.5 rotate-45 border-line-strong bg-surface-1",
            tail === "right" && "-right-[6px] bottom-5 border-r border-t",
            tail === "bottom" && "-bottom-[6px] right-6 border-b border-r",
          )}
        />
      )}
    </div>
  );
}

/** The two buttons of an ask. Decorative by default (inside illustrations); pass handlers to make them real. */
export function AskButtons({
  pressed,
  onJoin,
  onDecline,
  size = "md",
}: {
  pressed?: "join" | "decline" | null;
  onJoin?: () => void;
  onDecline?: () => void;
  size?: "sm" | "md";
}) {
  const interactive = Boolean(onJoin || onDecline);
  const Tag = interactive ? "button" : "span";
  const h = size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-8 px-3 text-[12.5px]";
  return (
    <div className="flex gap-1.5">
      <Tag
        {...(interactive ? { type: "button" as const, onClick: onJoin } : {})}
        className={cn(
          "inline-flex items-center justify-center rounded-sm font-medium transition-[background-color,transform] duration-150",
          h,
          "bg-violet text-[#120f1f] light:text-white",
          pressed === "join" && "scale-[0.96] brightness-110",
          interactive && "hover:brightness-110 active:scale-[0.97]",
        )}
      >
        Join
      </Tag>
      <Tag
        {...(interactive ? { type: "button" as const, onClick: onDecline } : {})}
        className={cn(
          "inline-flex items-center justify-center rounded-sm border border-line text-muted transition-colors duration-150",
          h,
          pressed === "decline" && "bg-surface-3 text-fg",
          interactive && "hover:border-line-strong hover:text-fg",
        )}
      >
        Not now
      </Tag>
    </div>
  );
}
