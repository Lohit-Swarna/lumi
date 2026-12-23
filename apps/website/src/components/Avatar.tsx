/** A tinted initials avatar for the illustrated meeting participants. */
export function Avatar({ initials, hue, size = 40 }: { initials: string; hue: number; size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-medium text-fg"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.32),
        background: `color-mix(in oklab, hsl(${hue} 60% 60%) 22%, var(--mm-surface-3))`,
        boxShadow: `inset 0 0 0 1px color-mix(in oklab, hsl(${hue} 60% 60%) 30%, transparent)`,
      }}
      aria-hidden
    >
      {initials}
    </span>
  );
}

export const PEOPLE = [
  { name: "Priya", initials: "PR", hue: 265 },
  { name: "Sam", initials: "SA", hue: 215 },
  { name: "Lena", initials: "LE", hue: 160 },
  { name: "You", initials: "YO", hue: 30 },
];
