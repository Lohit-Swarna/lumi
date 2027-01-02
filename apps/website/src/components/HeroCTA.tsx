import { ArrowRight, Download } from "lucide-react";
import { cn } from "../lib/cn";
import { DownloadLink } from "./DownloadLink";
import { OS_LABEL, PRIMARY_DOWNLOAD, type OS } from "../lib/os";
import { link } from "../lib/page";
import { useRelease } from "../lib/release";
import { useOS } from "../lib/useOS";

const label = (o: OS) => (o === "mac" ? "Mac" : OS_LABEL[o]);

/** The main download for the visitor's computer, with the other computer and the demo beside it. */
export function HeroCTA({ center = false, lgLeft = false }: { center?: boolean; dark?: boolean; lgLeft?: boolean }) {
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
  const pill = "inline-flex h-12 items-center gap-2 rounded-xl px-6 text-[16px] font-medium transition-[transform,background-color,border-color,box-shadow] duration-200 hover:-translate-y-0.5 active:translate-y-0";
  const main = "btn-primary";
  return (
    <div className={cn("flex flex-col gap-4", center && "items-center", lgLeft && "lg:items-start")}>
      <div className={cn("flex flex-col gap-3 sm:flex-row", center && "items-center")}>
        {phone ? (
          <a href={link("download")} className={cn(pill, main)}>
            Get Lumi for your computer <ArrowRight size={17} strokeWidth={2} />
          </a>
        ) : (
          <>
            <DownloadLink href={first ?? link("download")} className={cn(pill, main)}>
              {first ? <Download size={17} strokeWidth={2} /> : null}
              Download for {label(desktop)}
            </DownloadLink>
            <DownloadLink href={second ?? link("download")} className={cn(pill, "glass text-ink hover:border-[rgb(var(--fx)/0.35)]")}>
              Get it for {label(other)}
            </DownloadLink>
          </>
        )}
      </div>
      <p className="text-[14.5px] text-muted">
        {phone
          ? "Lumi is made for Windows and Mac. Open this page on your computer to install it."
          : release.status === "ready"
            ? "Free and open source. It keeps itself up to date."
            : "Free and open source. The first release is almost ready."}
      </p>
    </div>
  );
}

