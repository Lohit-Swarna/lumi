import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

export type ThemePref = "dark" | "light" | "system";
import { migrateStorage, THEME_KEY as KEY } from "../lib/api";

interface ThemeCtx { pref: ThemePref; resolved: "dark" | "light"; setPref: (p: ThemePref) => void; toggle: () => void }
const Ctx = createContext<ThemeCtx | null>(null);

function systemLight() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches;
}

function readPref(): ThemePref {
  migrateStorage();
  try {
    const v = localStorage.getItem(KEY);
    return v === "dark" || v === "light" || v === "system" ? v : "system";
  } catch {
    return "system";
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>(readPref);
  const [sysLight, setSysLight] = useState<boolean>(systemLight);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: light)");
    if (!mq) return;
    const h = (e: MediaQueryListEvent) => setSysLight(e.matches);
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, []);

  const resolved: "dark" | "light" = pref === "system" ? (sysLight ? "light" : "dark") : pref;
  useEffect(() => {
    document.documentElement.classList.toggle("light", resolved === "light");
  }, [resolved]);

  const setPref = useCallback((p: ThemePref) => {
    setPrefState(p);
    try {
      localStorage.setItem(KEY, p);
    } catch {
      /* private mode */
    }
  }, []);
  const toggle = useCallback(() => setPref(resolved === "dark" ? "light" : "dark"), [resolved, setPref]);

  return <Ctx.Provider value={{ pref, resolved, setPref, toggle }}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useTheme outside ThemeProvider");
  return c;
}
