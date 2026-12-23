// Lumi, the orb. Drawn from the shapes of packages/ui/mascot.svg; states are CSS classes
// (see mascot.css and packages/ui/brand.md). Blinks are scheduled here (every 4-7 s).
import { prefersReducedMotion } from "./tauri";
import type { MascotState } from "./types";

let seq = 0;

export function mascotSvg(extraClass = ""): string {
  const id = `lm${++seq}`;
  return `<div class="lumi ${extraClass}" data-state="idle" aria-hidden="true">
  <span class="lumi-ring"></span><span class="lumi-ring lumi-ring-2"></span>
  <svg class="lumi-svg" viewBox="0 0 256 256" fill="none">
    <defs>
      <radialGradient id="${id}b" cx="0.38" cy="0.32" r="0.78">
        <stop offset="0" stop-color="#e9e3ff"/><stop offset="0.35" stop-color="#b9a4ff"/>
        <stop offset="0.75" stop-color="#7f6cf2"/><stop offset="1" stop-color="#5b7be8"/>
      </radialGradient>
      <radialGradient id="${id}g" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0.55" stop-color="#a78bfa" stop-opacity="0.38"/><stop offset="1" stop-color="#a78bfa" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="${id}e" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0.55" stop-color="#f87171" stop-opacity="0.42"/><stop offset="1" stop-color="#f87171" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="${id}s" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.55"/>
        <stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </linearGradient>
      <clipPath id="${id}c"><circle cx="128" cy="128" r="84"/></clipPath>
    </defs>
    <circle class="lumi-glow" cx="128" cy="128" r="124" fill="url(#${id}g)"/>
    <circle class="lumi-glow-err" cx="128" cy="128" r="124" fill="url(#${id}e)"/>
    <g class="lumi-body">
      <circle cx="128" cy="128" r="84" fill="url(#${id}b)"/>
      <ellipse cx="100" cy="92" rx="26" ry="15" fill="#fff" fill-opacity="0.35" transform="rotate(-24 100 92)"/>
      <g clip-path="url(#${id}c)"><g transform="rotate(18 128 128)"><rect class="lumi-shimmer" x="-40" y="0" width="56" height="256" fill="url(#${id}s)"/></g></g>
      <g class="lumi-eyes">
        <rect class="lumi-eye" x="100" y="116" width="16" height="30" rx="8" fill="#17161f"/>
        <rect class="lumi-eye" x="140" y="116" width="16" height="30" rx="8" fill="#17161f"/>
      </g>
      <g class="lumi-lids">
        <rect x="97" y="132" width="22" height="7" rx="3.5" fill="#17161f"/>
        <rect x="137" y="132" width="22" height="7" rx="3.5" fill="#17161f"/>
      </g>
    </g>
  </svg>
  <span class="lumi-rec" title="Recording"></span>
</div>`;
}

const blinkTimers = new WeakMap<HTMLElement, number>();

/** Set the state of an orb element and keep it blinking. */
export function setMascot(el: HTMLElement | null, state: MascotState, opts: { recording?: boolean } = {}) {
  if (!el) return;
  if (el.dataset.state !== state) el.dataset.state = state;
  el.classList.toggle("is-recording", !!opts.recording);
  if (!blinkTimers.has(el)) scheduleBlink(el);
}

function scheduleBlink(el: HTMLElement) {
  const delay = 4000 + Math.random() * 3000;
  const t = window.setTimeout(() => {
    if (!el.isConnected) {
      blinkTimers.delete(el);
      return;
    }
    const s = el.dataset.state;
    if (!prefersReducedMotion() && (s === "idle" || s === "listening" || s === "asking")) {
      el.classList.add("blink");
      window.setTimeout(() => el.classList.remove("blink"), 140);
    }
    scheduleBlink(el);
  }, delay);
  blinkTimers.set(el, t);
}

/** Voice level 0..1 drives the glow while speaking/listening. */
export function setLevel(el: HTMLElement | null, level: number) {
  if (!el) return;
  const v = Math.max(0, Math.min(1, level * 4));
  el.style.setProperty("--level", v.toFixed(3));
}
