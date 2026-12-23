// Small "MeetMind is transcribing" indicator injected into the Meet page while a session runs.
// Lives in a closed shadow root so Meet's styles cannot touch it and it cannot touch Meet's.

export interface PillOptions {
  onStop: () => void;
  warnSpeakIntoCall: boolean;
}

const CSS = `
:host { all: initial; }
.pill {
  position: fixed; left: 16px; bottom: 96px; z-index: 2147483646;
  display: flex; align-items: center; gap: 10px;
  padding: 6px 6px 6px 12px; border-radius: 10px;
  background: rgba(17, 17, 21, 0.92); color: #f3f0ea;
  border: 1px solid #34343e; box-shadow: 0 8px 24px rgba(0,0,0,0.35);
  font: 500 12.5px/1.2 "Inter Variable", Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  letter-spacing: 0.005em; backdrop-filter: blur(8px);
  transition: opacity 180ms cubic-bezier(0.22, 1, 0.36, 1), transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  user-select: none;
}
.pill.min .label, .pill.min .warn { display: none; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: #f87171; box-shadow: 0 0 0 0 rgba(248,113,113,0.6); animation: pulse 2s infinite; flex: none; }
@keyframes pulse { 0% { box-shadow: 0 0 0 0 rgba(248,113,113,0.55); } 70% { box-shadow: 0 0 0 6px rgba(248,113,113,0); } 100% { box-shadow: 0 0 0 0 rgba(248,113,113,0); } }
@media (prefers-reduced-motion: reduce) { .dot { animation: none; } }
.label { white-space: nowrap; }
.warn { color: #f5c26b; font-size: 11.5px; white-space: nowrap; }
button {
  all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
  padding: 5px 9px; border-radius: 6px; font: 500 12px/1 inherit; font-family: inherit;
  color: #f3f0ea; background: #1e1e25; border: 1px solid #34343e;
}
button:hover { background: #26262e; }
button:focus-visible { outline: 2px solid rgba(167,139,250,0.6); outline-offset: 1px; }
.sq { width: 8px; height: 8px; border-radius: 2px; background: #f87171; }
.min-btn { padding: 5px 6px; color: #8f8d99; }
`;

export class RecordingPill {
  private host: HTMLElement | null = null;
  private root: ShadowRoot | null = null;

  constructor(private doc: Document) {}

  get shown(): boolean {
    return !!this.host?.isConnected;
  }

  show(opts: PillOptions): void {
    if (this.shown) {
      this.setWarning(opts.warnSpeakIntoCall);
      return;
    }
    const host = this.doc.createElement("meetmind-indicator");
    host.setAttribute("data-meetmind", "pill");
    const root = host.attachShadow({ mode: "closed" });
    const style = this.doc.createElement("style");
    style.textContent = CSS;
    const pill = this.doc.createElement("div");
    pill.className = "pill";
    pill.setAttribute("role", "status");
    pill.setAttribute("aria-live", "polite");

    const dot = this.doc.createElement("span");
    dot.className = "dot";
    dot.setAttribute("aria-hidden", "true");
    const label = this.doc.createElement("span");
    label.className = "label";
    label.textContent = "MeetMind is transcribing";
    const warn = this.doc.createElement("span");
    warn.className = "warn";
    warn.textContent = "Others can hear the assistant";
    warn.hidden = !opts.warnSpeakIntoCall;

    const stop = this.doc.createElement("button");
    stop.type = "button";
    stop.setAttribute("aria-label", "Stop MeetMind transcription");
    const sq = this.doc.createElement("span");
    sq.className = "sq";
    stop.append(sq, this.doc.createTextNode("Stop"));
    stop.addEventListener("click", (e) => {
      e.stopPropagation();
      opts.onStop();
    });

    const min = this.doc.createElement("button");
    min.type = "button";
    min.className = "min-btn";
    min.setAttribute("aria-label", "Collapse indicator");
    min.textContent = "–";
    min.addEventListener("click", (e) => {
      e.stopPropagation();
      pill.classList.toggle("min");
      min.setAttribute("aria-label", pill.classList.contains("min") ? "Expand indicator" : "Collapse indicator");
    });

    pill.append(dot, label, warn, stop, min);
    root.append(style, pill);
    this.doc.body.appendChild(host);
    this.host = host;
    this.root = root;
  }

  setWarning(on: boolean): void {
    const warn = this.root?.querySelector(".warn") as HTMLElement | null;
    if (warn) warn.hidden = !on;
  }

  /** Re-attach if Meet replaced the body content. */
  ensureAttached(): void {
    if (this.host && !this.host.isConnected) this.doc.body.appendChild(this.host);
  }

  hide(): void {
    this.host?.remove();
    this.host = null;
    this.root = null;
  }
}
