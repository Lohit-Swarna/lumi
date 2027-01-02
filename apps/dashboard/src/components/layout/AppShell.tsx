import * as D from "@radix-ui/react-dialog";
import { Menu, Search } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { isDemo } from "../../lib/api";
import { ApprovalBanner } from "../ApprovalBanner";
import { Logo } from "../Logo";
import { SetupBanner } from "../SetupBanner";
import { CrashReportBanner } from "../support/CrashReportBanner";
import { Dot } from "../ui/badge";
import { CommandPalette, useCommandShortcut } from "./CommandPalette";
import { KeyboardShortcuts } from "./Shortcuts";
import { Sidebar } from "./Sidebar";

/** The search box in the top bar: searches every meeting (opens /search?q=). */
export function TopSearch({ className }: { className?: string }) {
  const nav = useNavigate();
  const loc = useLocation();
  const [q, setQ] = useState("");
  useEffect(() => {
    if (loc.pathname === "/search") setQ(new URLSearchParams(loc.search).get("q") ?? "");
  }, [loc.pathname, loc.search]);
  function submit(e: FormEvent) {
    e.preventDefault();
    const v = q.trim();
    if (v) nav(`/search?q=${encodeURIComponent(v)}`);
  }
  return (
    <form role="search" onSubmit={submit} className={className}>
      <label className="flex h-8 w-full items-center gap-2 rounded-sm border border-line bg-surface-1 px-2.5 text-[13px] text-muted focus-within:border-violet/60">
        <Search className="size-3.5 shrink-0" aria-hidden />
        <input
          type="search"
          aria-label="Search meetings"
          placeholder="Search meetings"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-faint"
        />
      </label>
    </form>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [palette, setPalette] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [keys, setKeys] = useState(false);
  const toggle = useCallback((fn: (o: boolean) => boolean) => setPalette(fn), []);
  useCommandShortcut(toggle);
  const loc = useLocation();

  return (
    <div className="flex h-full">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[90] focus:rounded-sm focus:bg-surface-3 focus:px-3 focus:py-2">Skip to content</a>
      {/* desktop: full sidebar; tablet: icon rail */}
      <aside className="hidden shrink-0 border-r border-line lg:block"><Sidebar onSearch={() => setPalette(true)} onShortcuts={() => setKeys(true)} /></aside>
      <aside className="hidden shrink-0 border-r border-line md:block lg:hidden"><Sidebar rail onSearch={() => setPalette(true)} /></aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-sidebar px-3 md:hidden">
          <D.Root open={drawer} onOpenChange={setDrawer}>
            <D.Trigger className="rounded-sm p-1.5 text-muted hover:bg-hover hover:text-fg" aria-label="Open navigation"><Menu className="size-5" /></D.Trigger>
            <D.Portal>
              <D.Overlay className="fixed inset-0 z-50 bg-overlay" />
              <D.Content className="fixed inset-y-0 left-0 z-50 border-r border-line shadow-elevated outline-none data-[state=open]:animate-[fade-in_160ms_var(--mm-ease)]">
                <D.Title className="sr-only">Navigation</D.Title>
                <D.Description className="sr-only">Main navigation</D.Description>
                <Sidebar onSearch={() => { setDrawer(false); setPalette(true); }} onNavigate={() => setDrawer(false)} />
              </D.Content>
            </D.Portal>
          </D.Root>
          <Logo />
          {isDemo() && <span className="ml-2 inline-flex h-5 items-center gap-1 rounded-[5px] border border-dashed border-warn/50 px-1.5 text-[11px] font-medium text-warn"><Dot tone="amber" />Demo</span>}
          <button type="button" onClick={() => setPalette(true)} className="ml-auto rounded-sm p-1.5 text-muted hover:bg-hover hover:text-fg" aria-label="Search"><Search className="size-5" /></button>
        </header>
        <div className="hidden h-12 shrink-0 items-center border-b border-line px-4 md:flex sm:px-8">
          <TopSearch className="w-full max-w-md" />
        </div>
        <main id="main" key={loc.pathname.split("/")[1]} className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          <ApprovalBanner />
          <SetupBanner />
          <CrashReportBanner />
          {children}
        </main>
      </div>
      <CommandPalette open={palette} onOpenChange={setPalette} />
      <KeyboardShortcuts open={keys} onOpenChange={setKeys} />
    </div>
  );
}
