import type { CSSProperties } from "react";
import { cn } from "../lib/cn";

/**
 * Small hand-drawn marks (brand.md, "Illustration"): an arrow that points at a real part of the app and
 * a short underline. Drawn as single strokes with a slightly uneven line, in the current text colour.
 */
export function Arrow({ className, style, flip = false, curve = "down" }: { className?: string; style?: CSSProperties; flip?: boolean; curve?: "down" | "up" }) {
  const d =
    curve === "down"
      ? "M6 10c22-6 48-2 66 14 14 12 21 28 22 46"
      : "M6 64c20 4 46-2 63-18 13-12 20-27 23-42";
  const head = curve === "down" ? "M82 58l12 14 9-16" : "M80 14l13-11 8 16";
  return (
    <svg viewBox="0 0 110 80" fill="none" aria-hidden className={cn("overflow-visible", className)} style={{ transform: flip ? "scaleX(-1)" : undefined, ...style }}>
      <path d={d} stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d={head} stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Underline({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 220 14" preserveAspectRatio="none" fill="none" aria-hidden className={cn("h-3 w-full", className)}>
      <path d="M3 9c38-5 80-7 124-5 30 1 58 3 90 0" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** A note written in the margin beside a screenshot. */
export function MarginNote({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn("max-w-[15rem] text-[15px] font-medium leading-snug text-violet-brand", className)}>{children}</p>;
}

/** Where the site's files live, relative to this page. */
export function asset(path: string): string {
  const root = (typeof document !== "undefined" && document.body?.dataset.root) || "./";
  return `${root}${path}`;
}

/** A product shot in the visitor's theme: the light picture on paper, the dark one in the evening. */
export function Shot({ name, alt, width, height, className, themed = true, eager = false, suffix = "" }: { name: string; alt: string; width: number; height: number; className?: string; themed?: boolean; eager?: boolean; suffix?: string }) {
  const load = eager ? "eager" : "lazy";
  if (!themed) return <img src={asset(`shots/${name}.webp`)} alt={alt} width={width} height={height} loading={load} decoding="async" className={cn("block h-auto w-full", className)} />;
  return (
    <>
      <img src={asset(`shots/${name}-light${suffix}.webp`)} alt={alt} width={width} height={height} loading={load} decoding="async" className={cn("hidden h-auto w-full light:block", className)} />
      <img src={asset(`shots/${name}-dark${suffix}.webp`)} alt={alt} width={width} height={height} loading={load} decoding="async" className={cn("block h-auto w-full light:hidden", className)} />
    </>
  );
}
