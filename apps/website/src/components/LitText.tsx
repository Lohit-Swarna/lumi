import { m, useScroll, useTransform, type MotionValue } from "motion/react";
import { useRef } from "react";
import { useReducedMotion } from "../lib/useReducedMotion";

function Word({ word, progress, range, accent }: { word: string; progress: MotionValue<number>; range: [number, number]; accent: boolean }) {
  const opacity = useTransform(progress, range, [0.16, 1]);
  return (
    <m.span style={{ opacity }} className={accent ? "font-[family-name:var(--font-serif)] italic text-lilac" : undefined}>
      {word}{" "}
    </m.span>
  );
}

/** A big statement whose words light up one by one as it scrolls through the screen. Words in *stars* get the accent. */
export function LitText({ text, className, as = "p", id }: { text: string; className?: string; as?: "p" | "h2"; id?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 0.85", "end 0.45"] });
  const words = text.split(" ");
  const Tag = as;
  if (reduced) {
    return (
      <Tag id={id} className={className}>
        {words.map((w, i) => (
          <span key={i} className={w.startsWith("*") ? "font-[family-name:var(--font-serif)] italic text-lilac" : undefined}>
            {w.replace(/\*/g, "")}{" "}
          </span>
        ))}
      </Tag>
    );
  }
  return (
    <Tag id={id} ref={ref} className={className}>
      {words.map((w, i) => (
        <Word key={i} word={w.replace(/\*/g, "")} accent={w.startsWith("*")} progress={scrollYProgress} range={[i / words.length, (i + 1) / words.length]} />
      ))}
    </Tag>
  );
}
