import { useEffect, useState } from "react";
import { currentOS, type OS } from "./os";

/**
 * The visitor's OS. Starts as "mac" (the most common desktop for this audience, and a stable first
 * render), then corrects itself on mount.
 */
export function useOS(): OS {
  const [os, setOS] = useState<OS>("mac");
  useEffect(() => setOS(currentOS()), []);
  return os;
}
