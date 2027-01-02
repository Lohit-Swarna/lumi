import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";
import { useAccount } from "../lib/account/AccountProvider";

/**
 * A link to a Lumi installer. Visitors who aren't signed in are asked to sign in first, and the download
 * starts on its own once they're back. While website accounts are switched off it is a plain link.
 */
export function DownloadLink({ href, children, ...rest }: { href: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const { status, requestDownload } = useAccount();
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (status === "off" || status === "signed-in") return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    requestDownload(href);
  };
  return (
    <a href={href} onClick={onClick} {...rest}>
      {children}
    </a>
  );
}
