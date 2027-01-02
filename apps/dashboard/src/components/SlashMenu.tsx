import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { completion, matchCommands, usageLine, type SlashCommand } from "../lib/slashCommands";
import { cn } from "../lib/utils";
import { Kbd } from "./ui/kbd";

/**
 * The list of slash commands that opens while the box holds "/" and part of a name.
 * Arrow keys move, Enter or Tab picks, Escape closes. Put `menu` right after the text box, inside a
 * `relative` wrapper, spread `inputProps` on the box and call `onKeyDown` first in its key handler.
 */
export function useSlashMenu({ value, setValue, commands }: { value: string; setValue: (v: string) => void; commands: SlashCommand[] }) {
  const id = useId();
  const [active, setActive] = useState(0);
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const matches = useMemo(() => matchCommands(value, commands), [value, commands]);
  const open = matches.length > 0 && closedFor !== value;
  const current = Math.min(active, Math.max(0, matches.length - 1));

  function pick(c: SlashCommand) {
    setValue(completion(c));
    setActive(0);
  }

  /** True when the key was the menu's: the caller should do nothing more with it. */
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>): boolean {
    if (!open) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((current + step + matches.length) % matches.length);
      return true;
    }
    if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
      const c = matches[current];
      // a finished name that needs nothing more ("/summary"): Enter runs it
      if (e.key === "Enter" && !c.usage && value.slice(1).toLowerCase() === c.name) return false;
      e.preventDefault();
      pick(c);
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setClosedFor(value);
      return true;
    }
    return false;
  }

  const optionId = (i: number) => `${id}-cmd-${i}`;
  // the box stays a text box (a textarea can't be a combobox); the list is tied to it by id
  const inputProps = {
    "aria-controls": open ? `${id}-list` : undefined,
    "aria-autocomplete": "list" as const,
    "aria-activedescendant": open ? optionId(current) : undefined,
  };

  const menu = open ? (
    <div
      id={`${id}-list`}
      role="listbox"
      aria-label="Commands"
      className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-md border border-line-strong bg-surface-2 p-1 shadow-elevated animate-[pop-in_140ms_var(--mm-ease)]"
    >
      {matches.map((c, i) => (
        <div
          key={c.name}
          id={optionId(i)}
          role="option"
          aria-selected={i === current}
          // mousedown, not click: the text box keeps its focus
          onMouseDown={(e) => {
            e.preventDefault();
            pick(c);
          }}
          onMouseEnter={() => setActive(i)}
          className={cn("flex cursor-default items-baseline gap-3 rounded-[5px] px-2 py-1.5 text-[13px]", i === current && "bg-hover")}
        >
          <span className="shrink-0 font-mono text-[12.5px] text-fg">{usageLine(c)}</span>
          <span className="min-w-0 flex-1 truncate text-[12px] text-muted">{c.description}</span>
        </div>
      ))}
      <div className="mt-1 flex items-center gap-2 border-t border-line px-2 pb-0.5 pt-1.5 text-[11px] text-faint">
        <Kbd>↑</Kbd><Kbd>↓</Kbd> to move <Kbd>Enter</Kbd> to pick <Kbd>Esc</Kbd> to close
      </div>
    </div>
  ) : null;

  return { open, menu, onKeyDown, inputProps };
}
