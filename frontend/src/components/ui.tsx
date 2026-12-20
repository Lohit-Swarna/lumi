import { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2 } from "lucide-react";
import type { Source, Status } from "../lib/api";
import { PLATFORM_LABEL } from "../lib/format";

export function cx(...c: (string | false | null | undefined)[]) { return c.filter(Boolean).join(" "); }

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-2xl border border-zinc-200/80 bg-white shadow-sm", className)}>{children}</div>;
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" | "outline"; loading?: boolean; icon?: ReactNode };
export function Button({ variant = "primary", loading, icon, children, className, disabled, ...rest }: BtnProps) {
  const styles = {
    primary: "bg-indigo-600 text-white hover:bg-indigo-500 shadow-sm shadow-indigo-600/20",
    outline: "border border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50",
    ghost: "text-zinc-600 hover:bg-zinc-100",
    danger: "bg-rose-600 text-white hover:bg-rose-500",
  }[variant];
  return (
    <button {...rest} disabled={disabled || loading}
      className={cx("inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50", styles, className)}>
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

const STATUS: Record<Status, [string, string]> = {
  pending: ["Queued", "bg-zinc-100 text-zinc-700"],
  launching: ["Starting", "bg-sky-50 text-sky-700"],
  joining: ["Joining", "bg-sky-50 text-sky-700"],
  waiting_admission: ["Waiting to be admitted", "bg-amber-50 text-amber-700"],
  in_meeting: ["Live", "bg-emerald-50 text-emerald-700"],
  ending: ["Wrapping up", "bg-violet-50 text-violet-700"],
  ended: ["Ended", "bg-zinc-100 text-zinc-600"],
  failed: ["Failed", "bg-rose-50 text-rose-700"],
};

export function StatusPill({ status }: { status: Status }) {
  const [label, style] = STATUS[status] ?? [status, "bg-zinc-100 text-zinc-700"];
  const live = status === "in_meeting";
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium", style)}>
      <span className={cx("relative size-1.5 rounded-full bg-current", live && "live-dot")} />
      {label}
    </span>
  );
}

export function PlatformIcon({ platform, className = "size-9" }: { platform: string; className?: string }) {
  if (platform.includes("teams"))
    return (
      <svg viewBox="0 0 40 40" className={className} aria-label="Microsoft Teams"><rect width="40" height="40" rx="10" fill="#5059C9" />
        <path d="M11 13h14v3.5h-5.2V29h-3.6V16.5H11z" fill="#fff" /><circle cx="29.5" cy="14.5" r="3" fill="#7B83EB" /></svg>
    );
  return (
    <svg viewBox="0 0 40 40" className={className} aria-label="Google Meet"><rect width="40" height="40" rx="10" fill="#fff" stroke="#e4e4e7" />
      <path d="M9 14a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2z" fill="#00832d" />
      <path d="M25 17.5l6-4.5v14l-6-4.5z" fill="#00ac47" /><path d="M9 14a2 2 0 0 1 2-2h4v16h-4a2 2 0 0 1-2-2z" fill="#2684fc" />
      <path d="M19 12h4a2 2 0 0 1 2 2v4h-6z" fill="#ffba00" /></svg>
  );
}

export function PlatformLabel({ platform }: { platform: string }) {
  return <span>{PLATFORM_LABEL[platform] ?? platform}</span>;
}

export function Sources({ sources }: { sources: Source[] }) {
  if (!sources?.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {sources.map((s) => (
        <a key={s.url} href={s.url} target="_blank" rel="noreferrer noopener" title={s.snippet || s.title}
          className="group inline-flex max-w-xs items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs text-zinc-700 hover:border-indigo-300 hover:bg-indigo-50">
          <span className="rounded bg-indigo-600 px-1 font-semibold text-white">{s.index}</span>
          <span className="truncate group-hover:text-indigo-700">{s.title}</span>
          <span className="shrink-0 text-zinc-400">{s.domain}</span>
        </a>
      ))}
    </div>
  );
}

/** Render [n] markers in answers as superscript links to their sources. */
export function Cited({ text, sources }: { text: string; sources: Source[] }) {
  const byIndex = new Map(sources.map((s) => [s.index, s]));
  const parts = text.split(/(\[\d+\])/g);
  return (
    <>
      {parts.map((p, i) => {
        const m = p.match(/^\[(\d+)\]$/);
        const src = m && byIndex.get(Number(m[1]));
        return src ? (
          <a key={i} href={src.url} target="_blank" rel="noreferrer noopener"
            className="mx-0.5 rounded bg-indigo-100 px-1 align-super text-[10px] font-semibold text-indigo-700 hover:bg-indigo-200">{m![1]}</a>
        ) : <span key={i}>{p}</span>;
      })}
    </>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-zinc-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}

export const inputCls = "w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm outline-none transition placeholder:text-zinc-400 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10";

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className="flex w-full items-start gap-3 text-left">
      <span className={cx("mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition", checked ? "bg-indigo-600" : "bg-zinc-300")}>
        <span className={cx("size-4 rounded-full bg-white shadow transition", checked && "translate-x-4")} />
      </span>
      <span><span className="block text-sm font-medium text-zinc-800">{label}</span>
        {hint && <span className="block text-xs text-zinc-500">{hint}</span>}</span>
    </button>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 rounded-2xl bg-indigo-50 p-3 text-indigo-600">{icon}</div>
      <p className="font-medium text-zinc-800">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-zinc-500">{children}</div>}
    </div>
  );
}
