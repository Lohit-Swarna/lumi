import { useReducedMotion as useMotionReduced } from "motion/react";

/** True when the visitor asked the OS for reduced motion. */
export function useReducedMotion(): boolean {
  return useMotionReduced() ?? false;
}
