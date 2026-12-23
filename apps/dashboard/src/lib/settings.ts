import type { DeepPartial } from "./types";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Deep-merge `patch` into `base` without mutating either (arrays and scalars are replaced). */
export function deepMerge<T>(base: T, patch: DeepPartial<T> | undefined): T {
  if (!isObj(base) || !isObj(patch)) return (patch === undefined ? base : (patch as T));
  const out: Obj = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    const cur = (base as Obj)[k];
    out[k] = isObj(cur) && isObj(v) ? deepMerge(cur, v) : v;
  }
  return out as T;
}

/** Only the leaves of `next` that differ from `prev`, as a partial for PUT (deep merge on the server). */
export function diff<T>(prev: T, next: T): DeepPartial<T> {
  const out: Obj = {};
  if (!isObj(prev) || !isObj(next)) return out as DeepPartial<T>;
  for (const [k, v] of Object.entries(next)) {
    const p = prev[k];
    if (isObj(v) && isObj(p)) {
      const d = diff(p, v) as Obj;
      if (Object.keys(d).length) out[k] = d;
    } else if (!Object.is(p, v) && JSON.stringify(p) !== JSON.stringify(v)) {
      out[k] = v;
    }
  }
  return out as DeepPartial<T>;
}

export const isEmptyPatch = (p: object) => Object.keys(p).length === 0;

/** Immutable set at a dotted path, e.g. setPath(s, "audio.vad_threshold_db", -40). */
export function setPath<T>(obj: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split(".");
  const src = (isObj(obj) ? obj : {}) as Obj;
  return { ...src, [head]: rest.length ? setPath(src[head], rest.join("."), value) : value } as T;
}
