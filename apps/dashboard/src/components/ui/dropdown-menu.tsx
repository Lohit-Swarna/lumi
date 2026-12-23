import * as M from "@radix-ui/react-dropdown-menu";
import { Check, ChevronRight } from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cn } from "../../lib/utils";

export const DropdownMenu = M.Root;
export const DropdownMenuTrigger = M.Trigger;
export const DropdownMenuSub = M.Sub;

const panel = "z-50 min-w-44 overflow-hidden rounded-md border border-line-strong bg-surface-2 p-1 text-[13px] shadow-elevated data-[state=open]:animate-[pop-in_140ms_var(--mm-ease)]";
const item = "relative flex h-8 cursor-default select-none items-center gap-2 rounded-[5px] px-2 text-fg outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-hover data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:text-muted";

export function DropdownMenuContent({ className, align = "end", sideOffset = 6, ...p }: ComponentPropsWithoutRef<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content align={align} sideOffset={sideOffset} className={cn(panel, className)} {...p} />
    </M.Portal>
  );
}

export function DropdownMenuItem({ className, danger, ...p }: ComponentPropsWithoutRef<typeof M.Item> & { danger?: boolean }) {
  return <M.Item className={cn(item, danger && "text-bad data-[highlighted]:bg-[color-mix(in_oklab,var(--mm-red)_12%,transparent)] [&_svg]:text-bad", className)} {...p} />;
}

export function DropdownMenuCheckboxItem({ className, children, ...p }: ComponentPropsWithoutRef<typeof M.CheckboxItem>) {
  return (
    <M.CheckboxItem className={cn(item, "pr-7", className)} {...p}>
      {children}
      <M.ItemIndicator className="absolute right-2"><Check /></M.ItemIndicator>
    </M.CheckboxItem>
  );
}

export function DropdownMenuLabel({ className, ...p }: ComponentPropsWithoutRef<typeof M.Label>) {
  return <M.Label className={cn("px-2 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wider text-faint", className)} {...p} />;
}

export function DropdownMenuSeparator() {
  return <M.Separator className="-mx-1 my-1 h-px bg-line" />;
}

export function DropdownMenuSubTrigger({ children, className, ...p }: ComponentPropsWithoutRef<typeof M.SubTrigger>) {
  return (
    <M.SubTrigger className={cn(item, "data-[state=open]:bg-hover", className)} {...p}>
      {children}
      <ChevronRight className="ml-auto" />
    </M.SubTrigger>
  );
}

export function DropdownMenuSubContent({ className, ...p }: ComponentPropsWithoutRef<typeof M.SubContent>) {
  return (
    <M.Portal>
      <M.SubContent sideOffset={6} className={cn(panel, className)} {...p} />
    </M.Portal>
  );
}

export function MenuHint({ children }: { children: ReactNode }) {
  return <span className="ml-auto pl-4 text-[11.5px] text-faint">{children}</span>;
}
