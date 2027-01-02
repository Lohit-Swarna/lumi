import type { ReactNode } from "react";

/**
 * A plain wrapper. It used to fade content in on scroll; the quiet direction (Jan 2) keeps the page still,
 * so this now only renders its children in the element asked for.
 */
export function Reveal({ children, className, as = "div" }: { children: ReactNode; delay?: number; y?: number; className?: string; as?: "div" | "li" | "article" }) {
  const Tag = as;
  return <Tag className={className}>{children}</Tag>;
}
