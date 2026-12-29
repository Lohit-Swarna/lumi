import { ArrowRight, Download } from "lucide-react";
import { cn } from "../lib/cn";
import { DownloadLink } from "./DownloadLink";
import { OS_LABEL, PRIMARY_DOWNLOAD, type OS } from "../lib/os";
import { link } from "../lib/page";
import { useRelease } from "../lib/release";
import { useOS } from "../lib/useOS";

const label = (o: OS) => (o === "mac" ? "Mac" : OS_LABEL[o]);

/** The main download for the visitor's computer, with the other computer and the demo beside it. */
export function HeroCTA({ center = false }: { center?: boolean; dark?: boolean }) {
  const os = useOS();
  const release = useRelease();
  const desktop: OS = os === "mac" || os === "windows" || os === "linux" ? os : "windows";
  const other: OS = desktop === "mac" ? "windows" : "mac";
  const fileFor = (o: OS) => {
    const key = PRIMARY_DOWNLOAD[o];
    return release.status === "ready" && key ? release.files[key] : undefined;
  };
  const phone = os === "mobile";
  const first = fileFor(desktop);
  const second = fileFor(other);
  const pill = "inline-flex h-13 items-center gap-2 rounded-full px-7 text-[16px] font-medium transition-colors duration-200";
  return (
    <div className={cn("flex flex-col gap-4", center && "items-center")}>
      <div className={cn("flex flex-col gap-3 sm:flex-row", center && "items-center")}>
        {phone ? (
          <a href={link("download")} className={cn(pill, "bg-ink text-paper shadow-[0_10px_30px_-10px_rgba(214,204,255,0.5)] hover:bg-white")}>
            Get Lumi for your computer <ArrowRight size={17} strokeWidth={2} />
          </a>
        ) : (
          <>
            <DownloadLink href={first ?? link("download")} className={cn(pill, "bg-ink text-paper shadow-[0_10px_30px_-10px_rgba(214,204,255,0.5)] hover:bg-white")}>
              {first ? <Download size={17} strokeWidth={2} /> : null}
              Download for {label(desktop)}
            </DownloadLink>
            <DownloadLink href={second ?? link("download")} className={cn(pill, "glass text-ink hover:bg-white/10")}>
              Get it for {label(other)}
            </DownloadLink>
          </>
        )}
      </div>
      <p className="text-[14px] text-muted">
        {phone
          ? "Lumi is made for Windows and Mac. Open this page on your computer to install it."
          : release.status === "ready"
            ? `Lumi ${release.version}. Free and open source.`
            : "Free and open source. The first release is almost ready."}
      </p>
    </div>
  );
}

