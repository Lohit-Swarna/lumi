import { Keyboard, LogOut, Moon, Search, Sun } from "lucide-react";
import { NavLink } from "react-router-dom";
import { useMeetings } from "../../hooks/useMeetings";
import { useTheme } from "../../hooks/useTheme";
import { getToken, isDemo, setToken } from "../../lib/api";
import { isActive, meetingTitle } from "../../lib/format";
import { cn } from "../../lib/utils";
import { Logo, LogoMark } from "../Logo";
import { Dot } from "../ui/badge";
import { Kbd, modKey } from "../ui/kbd";
import { Tooltip } from "../ui/tooltip";
import { NAV } from "./nav";

/**
 * Left navigation. `rail` renders the icon-only variant used at tablet widths.
 */
export function Sidebar({ onSearch, onShortcuts, rail = false, onNavigate }: { onSearch: () => void; onShortcuts?: () => void; rail?: boolean; onNavigate?: () => void }) {
  const { meetings } = useMeetings();
  const { resolved, toggle } = useTheme();
  const live = (meetings ?? []).filter((m) => isActive(m.status)).slice(0, 4);
  const demo = isDemo();

  const tip = (label: string, node: React.ReactNode) => (rail ? <Tooltip content={label} side="right">{node}</Tooltip> : node);

  return (
    <div className={cn("flex h-full flex-col bg-sidebar", rail ? "w-14 items-center" : "w-60")}>
      <div className={cn("flex h-14 shrink-0 items-center", rail ? "justify-center" : "px-4")}>
        {rail ? <LogoMark /> : <Logo />}
      </div>

      <div className={cn("shrink-0 pb-2", rail ? "px-2" : "px-3")}>
        {tip(
          "Search",
          <button
            type="button"
            onClick={onSearch}
            aria-label="Search and jump (command palette)"
            className={cn(
              "flex h-8 w-full items-center gap-2 rounded-sm border border-line bg-surface-1 text-[12.5px] text-muted transition-colors hover:border-line-strong hover:text-fg",
              rail ? "justify-center" : "px-2.5",
            )}
          >
            <Search className="size-3.5" aria-hidden />
            {!rail && (
              <>
                <span className="mr-auto">Search</span>
                <Kbd>{modKey}</Kbd>
                <Kbd>K</Kbd>
              </>
            )}
          </button>,
        )}
      </div>

      <nav className="scroll-thin min-h-0 w-full flex-1 overflow-y-auto pb-4" aria-label="Main">
        {NAV.map((section) => (
          <div key={section.title || "main"} className={cn(section.title ? "mt-5" : "mt-2", rail ? "px-2" : "px-3")}>
            {!rail && section.title && <div className="mb-1 px-2 text-[12px] text-faint">{section.title}</div>}
            {rail && section.title && <div className="mx-auto mb-2 h-px w-6 bg-line" />}
            <ul className="space-y-px">
              {section.items.map(({ to, label, icon: Icon, end }) => (
                <li key={to}>
                  {tip(
                    label,
                    <NavLink
                      to={to}
                      end={end}
                      onClick={onNavigate}
                      aria-label={rail ? label : undefined}
                      className={({ isActive: on }) =>
                        cn(
                          "group flex h-8 items-center gap-2.5 rounded-sm text-[13px] transition-colors",
                          rail ? "justify-center" : "px-2",
                          on ? "bg-active font-medium text-fg" : "text-muted hover:bg-hover hover:text-fg",
                        )
                      }
                    >
                      {({ isActive: on }) => (
                        <>
                          <Icon className={cn("size-4 shrink-0", on ? "text-violet" : "text-faint group-hover:text-muted")} strokeWidth={1.75} aria-hidden />
                          {!rail && <span className="truncate">{label}</span>}
                        </>
                      )}
                    </NavLink>,
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}

        {live.length > 0 && (
          <div className={cn("mt-5", rail ? "px-2" : "px-3")}>
            {!rail && <div className="mb-1 px-2 text-[12px] text-faint">Live now</div>}
            {rail && <div className="mx-auto mb-2 h-px w-6 bg-line" />}
            <ul className="space-y-px">
              {live.map((m) => (
                <li key={m.id}>
                  {tip(
                    meetingTitle(m),
                    <NavLink
                      to={`/meetings/${m.id}`}
                      onClick={onNavigate}
                      aria-label={rail ? meetingTitle(m) : undefined}
                      className={({ isActive: on }) => cn("flex h-8 items-center gap-2.5 rounded-sm text-[13px]", rail ? "justify-center" : "px-2", on ? "bg-active text-fg" : "text-muted hover:bg-hover hover:text-fg")}
                    >
                      <span className="flex size-4 items-center justify-center"><Dot tone={m.status === "in_meeting" ? "green" : "amber"} pulse /></span>
                      {!rail && <span className="truncate">{meetingTitle(m)}</span>}
                    </NavLink>,
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </nav>

      <div className={cn("flex shrink-0 items-center gap-1 border-t border-line py-2.5", rail ? "flex-col px-2" : "px-3")}>
        {demo && !rail && (
          <span className="mr-auto inline-flex h-6 items-center gap-1.5 rounded-[5px] border border-dashed border-warn/50 px-2 text-[11.5px] font-medium text-warn" title="Made-up meetings to explore Lumi with; nothing here is real">
            <Dot tone="amber" />Sample meetings
          </span>
        )}
        {!demo && !rail && <span className="mr-auto px-1 text-[11.5px] text-faint">On this computer</span>}
        {demo && rail && tip("Demo data: sample data served in the browser", <span className="flex size-7 items-center justify-center" aria-label="Demo data"><Dot tone="amber" /></span>)}
        {onShortcuts &&
          tip(
            "Keyboard shortcuts (?)",
            <button type="button" onClick={onShortcuts} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" className="rounded-sm p-1.5 text-muted transition-colors hover:bg-hover hover:text-fg">
              <Keyboard className="size-4" />
            </button>,
          )}
        {tip(
          resolved === "dark" ? "Light theme" : "Dark theme",
          <button type="button" onClick={toggle} aria-label={resolved === "dark" ? "Switch to light theme" : "Switch to dark theme"} className="rounded-sm p-1.5 text-muted transition-colors hover:bg-hover hover:text-fg">
            {resolved === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>,
        )}
        {getToken() &&
          tip(
            "Sign out",
            <button type="button" onClick={() => { setToken(""); location.reload(); }} aria-label="Sign out" className="rounded-sm p-1.5 text-muted transition-colors hover:bg-hover hover:text-fg">
              <LogOut className="size-4" />
            </button>,
          )}
      </div>
    </div>
  );
}
