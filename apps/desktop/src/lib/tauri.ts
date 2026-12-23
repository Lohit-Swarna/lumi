// Thin wrappers around the Tauri API. Outside Tauri (a plain browser, for design work) calls go
// to an optional demo handler so the pages can be previewed with `npm run dev` + ?demo=...
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

type DemoHandler = (cmd: string, args?: Record<string, unknown>) => unknown;
let demo: DemoHandler | null = null;
const demoListeners = new Map<string, Set<(p: unknown) => void>>();

export function setDemo(handler: DemoHandler) {
  demo = handler;
}

export function demoEmit(event: string, payload: unknown) {
  demoListeners.get(event)?.forEach((f) => f(payload));
}

export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (inTauri) return invoke<T>(cmd, args);
  if (demo) return (await demo(cmd, args)) as T;
  throw new Error(`not running in the app (${cmd})`);
}

export async function on<T>(event: string, f: (payload: T) => void): Promise<UnlistenFn> {
  if (inTauri) return listen<T>(event, (e) => f(e.payload));
  const set = demoListeners.get(event) ?? new Set();
  set.add(f as (p: unknown) => void);
  demoListeners.set(event, set);
  return () => set.delete(f as (p: unknown) => void);
}

/** Backend REST call through the app (paths under /api only). */
export function api<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  return call<T>("api_request", { method, path, body: body ?? null });
}

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
