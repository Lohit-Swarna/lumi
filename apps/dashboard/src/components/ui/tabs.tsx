import * as T from "@radix-ui/react-tabs";
import type { ComponentPropsWithoutRef } from "react";
import { cn } from "../../lib/utils";

export const Tabs = T.Root;
export const TabsContent = T.Content;

export function TabsList({ className, ...p }: ComponentPropsWithoutRef<typeof T.List>) {
  return <T.List className={cn("flex items-center gap-4 border-b border-line", className)} {...p} />;
}

export function TabsTrigger({ className, ...p }: ComponentPropsWithoutRef<typeof T.Trigger>) {
  return (
    <T.Trigger
      className={cn(
        "relative -mb-px inline-flex h-9 items-center gap-1.5 border-b-2 border-transparent px-0.5 text-[13px] font-medium text-muted outline-none transition-colors hover:text-fg data-[state=active]:border-violet data-[state=active]:text-fg focus-visible:text-fg [&_svg]:size-3.5",
        className,
      )}
      {...p}
    />
  );
}

export function Count({ n, className }: { n: number; className?: string }) {
  return <span className={cn("rounded-[4px] bg-surface-3 px-1 text-[11px] tabular-nums text-muted", className)}>{n}</span>;
}
