/**
 * "Email recap": Lumi never sends mail. GET /api/meetings/{id}/recap-email gives the recipients, subject, body
 * and ready compose links; the button opens the one that matches the signed-in account (Gmail for Google,
 * Outlook for Microsoft, the computer's mail app otherwise). Pure helpers, unit tested.
 */
import type { RecapEmail } from "./types";

export type MailApp = "gmail" | "outlook" | "mailto";

export const MAIL_APPS: { id: MailApp; label: string }[] = [
  { id: "gmail", label: "Gmail" },
  { id: "outlook", label: "Outlook" },
  { id: "mailto", label: "Email app" },
];

export function mailAppFor(provider: string | null | undefined): MailApp {
  if (provider === "google") return "gmail";
  if (provider === "microsoft") return "outlook";
  return "mailto";
}

const enc = encodeURIComponent;

/** The compose link for an app; built from the recap when the server left one out. Only http(s)/mailto links. */
export function composeLink(r: RecapEmail, app: MailApp): string {
  const given = r.compose?.[app];
  if (typeof given === "string" && /^(https:\/\/|mailto:)/i.test(given)) return given;
  const to = (r.to ?? []).join(",");
  if (app === "gmail") return `https://mail.google.com/mail/?view=cm&fs=1&to=${enc(to)}&su=${enc(r.subject)}&body=${enc(r.body)}`;
  if (app === "outlook") return `https://outlook.office.com/mail/deeplink/compose?to=${enc(to)}&subject=${enc(r.subject)}&body=${enc(r.body)}`;
  return `mailto:${to.split(",").map(enc).join(",")}?subject=${enc(r.subject)}&body=${enc(r.body)}`;
}

export function openCompose(link: string): void {
  if (link.startsWith("mailto:")) window.location.href = link;
  else window.open(link, "_blank", "noopener,noreferrer");
}
