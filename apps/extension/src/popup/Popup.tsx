import { useEffect } from "react";
import { ArrowUpRight, PanelRight, Settings as SettingsIcon } from "lucide-react";
import { Button, Dot, ICON, ICON_SM, IconButton, Logo, Segmented, SectionLabel, cx } from "../ui/components";
import { useConnection, useLumi, useMeetTabs, usePrompts, useSession, useSettings, useTargetTab, useTheme } from "../ui/hooks";
import { LumiStatusLine } from "../ui/LumiStatus";
import { JoinPrompt } from "../ui/JoinPrompt";
import { SessionControls, openSettings } from "../ui/SessionControls";
import { isPromptLive } from "../shared/companion";
import { POLICY_OPTIONS } from "../ui/policy";
import { isActive, isMeetPageUrl, meetingCodeFromUrl } from "../shared/state";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2">
      <span className="text-[12px] text-muted">{label}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-right text-[12px] text-fg">{children}</span>
    </div>
  );
}

export function Popup() {
  const [settings, update, loaded] = useSettings();
  useTheme(settings.theme);
  const session = useSession();
  const tab = useTargetTab();
  const meetTabs = useMeetTabs();
  const lumi = useLumi(settings, loaded);
  // a team's Lumi: check that it answers (Lumi on this computer is checked by pairing)
  const [conn] = useConnection(settings, loaded && lumi.team);
  const meet = tab?.id !== undefined ? meetTabs[String(tab.id)] : undefined;
  const onMeet = isMeetPageUrl(tab?.url);
  const prompts = usePrompts();
  const prompt = tab?.id !== undefined ? prompts[String(tab.id)] : undefined;

  // Meet tabs opened before the extension was installed have no content script yet: inject it.
  useEffect(() => {
    if (tab?.id !== undefined && onMeet && !meet) {
      void chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] }).catch(() => undefined);
    }
  }, [tab?.id, onMeet, meet]);

  async function openPanel() {
    if (!tab?.windowId) return;
    try {
      await chrome.sidePanel.open({ windowId: tab.windowId });
      window.close();
    } catch {
      /* older Chrome */
    }
  }

  const teamLink = lumi.team && conn && (!conn.reachable || conn.authOk === false)
    ? { ...lumi, link: { tone: "bad" as const, text: !conn.reachable ? "Your team's Lumi isn't answering" : "Check the access code in Settings" } }
    : lumi;

  const meetStatus = (() => {
    if (!onMeet) return { tone: "idle" as const, text: "No Meet tab" };
    const code = meet?.meetingCode ?? (tab?.url ? meetingCodeFromUrl(tab.url) : null);
    if (!code) return { tone: "idle" as const, text: "Not in a meeting" };
    if (meet?.inCall) return { tone: "ok" as const, text: `In call · ${code}` };
    return { tone: "warn" as const, text: `Not joined · ${code}` };
  })();

  const live = isActive(session);
  const ended = session.status === "ended" && session.meetingId;

  return (
    <div className="w-[360px] bg-bg text-fg">
      <header className="flex items-center justify-between border-b border-line px-3.5 py-3">
        <div className="flex items-center gap-2.5">
          <Logo size={24} />
          <div>
            <div className="text-[13.5px] font-semibold leading-tight tracking-[-0.01em]">Lumi</div>
            <div className="text-[11.5px] leading-tight text-muted">Your meeting companion</div>
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <IconButton label="Open side panel" onClick={openPanel}>
            <PanelRight {...ICON} />
          </IconButton>
          <IconButton label="Settings" onClick={openSettings}>
            <SettingsIcon {...ICON} />
          </IconButton>
        </div>
      </header>

      <div className="space-y-3.5 p-3.5">
        <div className="divide-y divide-line rounded-md border border-line bg-surface-1">
          <div className="px-3 py-2.5">
            <LumiStatusLine lumi={teamLink} compact />
          </div>
          <Row label="Google Meet">
            <Dot tone={meetStatus.tone} />
            <span className="truncate font-[450]">{meetStatus.text}</span>
          </Row>
          {meet?.inCall && meet.title && (
            <Row label="Meeting">
              <span className="max-w-[210px] truncate" data-meeting-content>{meet.title}</span>
            </Row>
          )}
        </div>

        {!isActive(session) && isPromptLive(prompt) ? (
          <JoinPrompt prompt={prompt} compact />
        ) : (
          <SessionControls tab={tab} meet={meet} session={session} settings={settings} lumi={lumi} compact />
        )}

        {ended &&
          (session.dashboardLink ? (
            <a
              href={session.dashboardLink}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-between rounded-md border border-line bg-surface-1 px-3 py-2.5 text-[12.5px] hover:border-line-strong"
            >
              <span>
                <span className="font-medium text-fg">Session ended</span>
                <span className="text-muted"> · open the meeting page</span>
              </span>
              <ArrowUpRight {...ICON_SM} className="text-muted" />
            </a>
          ) : (
            <div className="rounded-md border border-line bg-surface-1 px-3 py-2.5 text-[12.5px]">
              <span className="font-medium text-fg">Session ended</span>
              <span className="text-muted"> · notes and summary are in the Lumi app</span>
            </div>
          ))}

        <div>
          <div className="mb-1.5 flex items-baseline justify-between">
            <SectionLabel>Response policy</SectionLabel>
            {live && <span className="text-[11px] text-faint">applies to the next session</span>}
          </div>
          <Segmented label="Response policy" value={settings.responsePolicy} options={POLICY_OPTIONS} onChange={(v) => void update({ responsePolicy: v })} />
          <p className="mt-1.5 text-[11.5px] leading-[1.45] text-muted">{POLICY_OPTIONS.find((p) => p.value === settings.responsePolicy)?.hint}</p>
        </div>

        <Button className={cx("w-full")} onClick={openPanel}>
          <PanelRight {...ICON_SM} />
          Open live side panel
        </Button>
      </div>
      <footer className="border-t border-line px-3.5 py-2.5 text-[11px] leading-[1.45] text-faint">
        Runs inside your own Meet tab. It is not a meeting participant.
      </footer>
    </div>
  );
}
