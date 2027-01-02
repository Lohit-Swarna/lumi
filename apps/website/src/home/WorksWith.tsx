import { MARKS, type Brand } from "../lib/brands";


/** A brand's mark in its own colour, or a plain initial where the brand doesn't publish one for this use. */
export function BrandMark({ brand, size = 22, mono = false }: { brand: Brand; size?: number; mono?: boolean }) {
  if (!brand.path)
    return (
      <span aria-hidden className="inline-flex items-center justify-center rounded-[6px] font-bold text-white" style={{ width: size, height: size, background: mono ? "currentColor" : brand.hex, fontSize: size * 0.5 }}>
        <span style={{ color: mono ? "var(--paper)" : "#fff" }}>{brand.name[brand.name.startsWith("Microsoft") ? 10 : 0]}</span>
      </span>
    );
  const dark = ["#000000", "#181717", "#172B4D"].includes(brand.hex);
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden className={dark && !mono ? "text-ink" : undefined} fill={mono || dark ? "currentColor" : brand.hex}>
      <path d={brand.path} />
    </svg>
  );
}

const LOGOS = ["googlemeet", "teams", "zoom", "googlecalendar", "slack", "notion", "googledocs", "linear", "jira", "github"];

/** A quiet row of the apps Lumi works with today, in one grey, the way product sites list them. */
export function LogoRow() {
  return (
    <div className="flex flex-col gap-5 border-t border-line pt-8 sm:flex-row sm:items-center sm:gap-10">
      <p className="mono shrink-0 text-[12px] text-muted">Works with</p>
      <ul className="flex flex-wrap items-center gap-x-7 gap-y-4 text-muted" aria-label="Apps Lumi works with">
        {LOGOS.map((id) => {
          const b = MARKS[id];
          if (!b) return null;
          return (
            <li key={id} className="flex items-center gap-2 text-[14px] transition-colors hover:text-ink">
              <BrandMark brand={b} size={16} mono />
              {b.name}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
