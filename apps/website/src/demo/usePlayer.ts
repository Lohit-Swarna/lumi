import { useCallback, useEffect, useRef, useState } from "react";

export type PlayerStatus = "idle" | "playing" | "paused" | "finished";

/**
 * A tiny clock for the scripted demo: t advances in real time while playing and stops at `duration`.
 * Large frame gaps (background tabs) are clamped so the script never jumps ahead unseen.
 */
export function usePlayer(duration: number) {
  const [t, setT] = useState(0);
  const [status, setStatus] = useState<PlayerStatus>("idle");
  const tRef = useRef(0);
  const raf = useRef<number | undefined>(undefined);

  const stopLoop = () => {
    if (raf.current !== undefined) cancelAnimationFrame(raf.current);
    raf.current = undefined;
  };

  const loop = useCallback(() => {
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      const next = Math.min(duration, tRef.current + dt);
      tRef.current = next;
      setT(next);
      if (next >= duration) {
        setStatus("finished");
        raf.current = undefined;
        return;
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }, [duration]);

  const play = useCallback(() => {
    stopLoop();
    if (tRef.current >= duration) {
      tRef.current = 0;
      setT(0);
    }
    setStatus("playing");
    loop();
  }, [duration, loop]);

  const pause = useCallback(() => {
    stopLoop();
    setStatus((s) => (s === "playing" ? "paused" : s));
  }, []);

  const restart = useCallback(() => {
    stopLoop();
    tRef.current = 0;
    setT(0);
    setStatus("playing");
    loop();
  }, [loop]);

  const reset = useCallback(() => {
    stopLoop();
    tRef.current = 0;
    setT(0);
    setStatus("idle");
  }, []);

  const skipToEnd = useCallback(() => {
    stopLoop();
    tRef.current = duration;
    setT(duration);
    setStatus("finished");
  }, [duration]);

  /** Jump to time `to` and keep playing from there. */
  const seek = useCallback(
    (to: number) => {
      stopLoop();
      tRef.current = Math.max(0, Math.min(duration, to));
      setT(tRef.current);
      setStatus("playing");
      loop();
    },
    [duration, loop],
  );

  useEffect(() => stopLoop, []);

  return { t, status, play, pause, restart, reset, skipToEnd, seek };
}
