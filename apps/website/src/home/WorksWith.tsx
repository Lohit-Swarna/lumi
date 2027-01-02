import { MARKS, type Brand } from "../lib/brands";

const ROW = ["googlemeet", "teams", "zoom", "slack", "notion", "googledocs", "linear", "jira", "asana", "trello", "clickup", "hubspot", "salesforce", "discord", "confluence", "todoist", "github", "googlecalendar", "zapier", "make"];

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

/** "Works with": the meeting apps and the places Lumi sends notes to, drifting past. */
export function WorksWith() {
  const items = ROW.map((id) => MARKS[id]!).filter(Boolean);
  const strip = (hidden: boolean) => (
    <ul className="flex shrink-0 items-center gap-3 pr-3" aria-hidden={hidden || undefined}>
      {items.map((b) => (
        <li key={b.id} className="glass flex items-center gap-2.5 whitespace-nowrap rounded-full px-4 py-2 text-[14.5px] font-medium text-ink">
          <BrandMark brand={b} size={18} />
          {b.name}
        </li>
      ))}
    </ul>
  );
  return (
    <div className="mx-auto max-w-[1240px]">
      <p className="text-center text-[15px] text-muted">Works with the meeting apps you already use, and sends notes where your team works</p>
      <div className="marquee-mask mt-6 overflow-hidden" role="region" aria-label="Apps Lumi works with">
        <div className="marquee">
          {strip(false)}
          {strip(true)}
        </div>
      </div>
    </div>
  );
}
