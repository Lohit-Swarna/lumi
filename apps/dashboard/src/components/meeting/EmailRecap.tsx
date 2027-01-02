import { ChevronDown, Mail } from "lucide-react";
import { useState } from "react";
import { useApi } from "../../hooks/useApi";
import { api, isUnsupported } from "../../lib/api";
import { composeLink, MAIL_APPS, mailAppFor, openCompose, type MailApp } from "../../lib/recapEmail";
import type { RecapEmail } from "../../lib/types";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, MenuHint } from "../ui/dropdown-menu";
import { toast } from "../ui/toast";

/**
 * "Email recap": opens a new email with the recap in the user's own mail (Lumi never sends mail). The main
 * button uses the mail of the signed-in account (Gmail for Google, Outlook for Microsoft, else the computer's
 * mail app); the menu offers all three.
 */
/** Open the recap email in the user's own mail (the /recap command). Lumi never sends it. */
export async function writeRecapEmail(meetingId: string, app?: MailApp): Promise<boolean> {
  let recap: RecapEmail;
  try {
    const mail = app ?? mailAppFor((await api.account().catch(() => null))?.account?.provider);
    recap = await api.recapEmail(meetingId);
    openCompose(composeLink(recap, mail));
  } catch (e) {
    toast.error(isUnsupported(e) ? "This version of Lumi can't write recap emails yet" : "Couldn't write the recap email", e);
    return false;
  }
  toast.info("Your email is ready", recap.to.length ? `To ${recap.to.length} participant${recap.to.length === 1 ? "" : "s"}. Check it, then send it yourself.` : "Add the recipients, then send it yourself.");
  return true;
}

export function EmailRecapButton({ meetingId }: { meetingId: string }) {
  const account = useApi(() => api.account());
  const [busy, setBusy] = useState(false);
  const preferred = mailAppFor(account.data?.account?.provider);

  async function open(app: MailApp) {
    setBusy(true);
    let recap: RecapEmail;
    try {
      recap = await api.recapEmail(meetingId);
    } catch (e) {
      toast.error(isUnsupported(e) ? "This version of Lumi can't write recap emails yet" : "Couldn't write the recap email", e);
      setBusy(false);
      return;
    }
    setBusy(false);
    openCompose(composeLink(recap, app));
    toast.info("Your email is ready", recap.to.length ? `To ${recap.to.length} participant${recap.to.length === 1 ? "" : "s"}. Check it, then send it yourself.` : "Add the recipients, then send it yourself.");
  }

  const label = MAIL_APPS.find((a) => a.id === preferred)!.label;
  return (
    <span className="inline-flex">
      <Button variant="outline" icon={<Mail />} loading={busy} disabled={busy} onClick={() => void open(preferred)} className="rounded-r-none" aria-label={`Email recap with ${label}`}>
        Email recap
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="-ml-px rounded-l-none" aria-label="Choose where to write the recap email" disabled={busy}>
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>Write the email in</DropdownMenuLabel>
          {MAIL_APPS.map((a) => (
            <DropdownMenuItem key={a.id} onSelect={() => void open(a.id)}>
              <Mail />
              {a.label}
              {a.id === preferred && <MenuHint>your account</MenuHint>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}
