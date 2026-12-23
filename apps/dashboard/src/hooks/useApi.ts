import { useCallback, useEffect, useRef, useState, type DependencyList } from "react";
import { isUnsupported } from "../lib/api";

export interface ApiState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  /** The server does not implement this endpoint (older backend). */
  unsupported: boolean;
  reload: () => Promise<void>;
  setData: (fn: T | ((prev: T | undefined) => T | undefined)) => void;
}

/** Load data from the API, tracking loading/error and whether the endpoint exists. */
export function useApi<T>(fn: () => Promise<T>, deps: DependencyList = [], opts: { pollMs?: number; enabled?: boolean } = {}): ApiState<T> {
  const [data, setDataState] = useState<T | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });
  const seq = useRef(0);
  const enabled = opts.enabled ?? true;

  const reload = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const v = await fnRef.current();
      if (my === seq.current) {
        setDataState(v);
        setError(null);
      }
    } catch (e) {
      if (my === seq.current) setError(e);
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled]);

  useEffect(() => {
    if (!opts.pollMs || !enabled) return;
    const t = window.setInterval(() => void reload(), opts.pollMs);
    return () => window.clearInterval(t);
  }, [opts.pollMs, enabled, reload]);

  const setData = useCallback((v: T | ((prev: T | undefined) => T | undefined)) => {
    setDataState((prev) => (typeof v === "function" ? (v as (p: T | undefined) => T | undefined)(prev) : v));
  }, []);

  return { data, error, loading: loading && data === undefined, unsupported: isUnsupported(error), reload, setData };
}
