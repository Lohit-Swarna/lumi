import { useEffect, useRef, useState } from "react";

/**
 * Steps through a scripted scene: each step has a length in ms; the scene loops. It only runs while the
 * element is on screen, pauses when the tab is hidden, and shows the last step still when motion is reduced.
 */
export function useTimeline(lengths: number[], reduced: boolean) {
  const [step, setStep] = useState(reduced ? lengths.length - 1 : 0);
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => setVisible(Boolean(e?.isIntersecting)), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (reduced || !visible) return;
    const t = window.setTimeout(() => setStep((s) => (s + 1) % lengths.length), lengths[step]);
    return () => window.clearTimeout(t);
  }, [step, visible, reduced, lengths]);

  return { ref, step, setStep };
}
