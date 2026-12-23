import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { cn } from "../../lib/utils";

export const fieldBase =
  "w-full rounded-sm border border-line bg-surface-2 px-2.5 text-[13px] text-fg outline-none transition-colors placeholder:text-faint hover:border-line-strong focus:border-violet/60 focus:ring-2 focus:ring-[var(--mm-ring)] disabled:opacity-60";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { icon?: ReactNode }>(function Input(
  { className, icon, ...p },
  ref,
) {
  if (!icon) return <input ref={ref} className={cn(fieldBase, "h-8", className)} {...p} />;
  return (
    <div className={cn("relative", className)}>
      <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-faint [&_svg]:size-3.5">{icon}</span>
      <input ref={ref} className={cn(fieldBase, "h-8 pl-8")} {...p} />
    </div>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} className={cn(fieldBase, "min-h-20 resize-none py-2 leading-relaxed", className)} {...p} />;
});

/** Label + control + hint, with the label wired to the control by id. */
export function Field({ label, hint, children, className, htmlFor }: { label: ReactNode; hint?: ReactNode; children: ReactNode | ((id: string) => ReactNode); className?: string; htmlFor?: string }) {
  const auto = useId();
  const id = htmlFor ?? auto;
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="block text-[12.5px] font-medium text-fg">{label}</label>
      {typeof children === "function" ? children(id) : children}
      {hint && <p className="text-[12px] leading-relaxed text-muted">{hint}</p>}
    </div>
  );
}
