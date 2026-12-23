import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "./useReducedMotion";

/**
 * Steps through `durations` (ms per step) in a loop. Pauses while the element is off screen or the tab
 * is hidden, so idle pages do no work. With reduced motion it stays on `still`.
 */
export function useSequence<T extends Element>(durations: number[], still: number) {
  const reduced = useReducedMotion();
  const ref = useRef<T>(null);
  const [step, setStep] = useState(reduced ? still : 0);

  useEffect(() => {
    if (reduced) {
      setStep(still);
      return;
    }
    let timer: number | undefined;
    let visible = true;
    let onScreen = true;
    let current = 0;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!visible || !onScreen) return;
      timer = window.setTimeout(() => {
        current = (current + 1) % durations.length;
        setStep(current);
        schedule();
      }, durations[current]);
    };
    const onVis = () => {
      visible = !document.hidden;
      schedule();
    };
    let io: IntersectionObserver | undefined;
    if (ref.current && "IntersectionObserver" in window) {
      io = new IntersectionObserver(([e]) => {
        onScreen = Boolean(e?.isIntersecting);
        schedule();
      });
      io.observe(ref.current);
    }
    document.addEventListener("visibilitychange", onVis);
    schedule();
    return () => {
      window.clearTimeout(timer);
      io?.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced, still, durations.length]);

  return { ref, step, reduced };
}
