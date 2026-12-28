import { ArrowUpRight, Bell, Download } from "lucide-react";
import { GitHubIcon } from "../components/GitHubIcon";
import { Mascot } from "../components/Mascot";
import { Button, ButtonLink } from "../components/ui/Button";
import { Reveal } from "../components/ui/Reveal";
import { CHROME_STORE_URL, GITHUB_URL, type DownloadKey } from "../config";
import { useAccount } from "../lib/account/AccountProvider";
import { cn } from "../lib/cn";
import { OS_LABEL, PRIMARY_DOWNLOAD, type OS } from "../lib/os";
import { useRelease, type ReleaseState } from "../lib/release";
import { useOS } from "../lib/useOS";

interface Platform {
  id: string;
  os: OS;
  name: string;
  detail: string;
  files: { key: DownloadKey; label: string }[];
}

export const PLATFORMS: Platform[] = [
  {
    id: "mac",
    os: "mac",
    name: "Mac",
    detail: "macOS 13 or later, Apple Silicon or Intel",
    files: [
      { key: "macArm", label: "Apple Silicon" },
      { key: "macIntel", label: "Intel" },
    ],
  },
  { id: "windows", os: "windows", name: "Windows", detail: "Windows 10 and 11, 64-bit", files: [{ key: "windows", label: "Installer" }] },
  {
    id: "linux",
    os: "linux",
    name: "Linux",
    detail: "Ubuntu 22.04, Debian 12, Fedora and newer",
    files: [
      { key: "linuxAppImage", label: "AppImage" },
      { key: "linuxDeb", label: ".deb" },
    ],
  },
];

export const REQUIREMENTS = "A computer from the last few years with 8 GB of memory (16 GB is better) and about 6 GB free. Lumi updates itself.";

function filesFor(p: Platform, release: ReleaseState) {
  if (release.status !== "ready") return [];
  return p.files.flatMap((f) => (release.files[f.key] ? [{ ...f, href: release.files[f.key]! }] : []));
}

function Status({ children }: { children: string }) {
  return <span className="inline-flex h-9 items-center rounded-full border-2 border-dashed border-ink/40 px-4 text-[14px] font-semibold text-ink/60">{children}</span>;
}

function ComingSoon() {
  const { status, openDialog } = useAccount();
  return (
    <Reveal className="sticker mt-12 flex flex-col items-start gap-6 bg-lilac p-7 sm:flex-row sm:items-center sm:p-8">
      <Mascot size={92} state="thinking" className="shrink-0" />
      <div className="flex-1">
        <h3 className="text-[24px] font-extrabold leading-tight tracking-[-0.02em] [font-stretch:115%]">The first release is almost here.</h3>
        <p className="mt-2 max-w-[560px] text-[16px] leading-relaxed text-ink/80">
          Lumi is being packaged for Mac, Windows and Linux. The buttons below switch on by themselves the moment it's out.
        </p>
      </div>
      <div className="flex w-full flex-col gap-2.5 sm:w-auto">
        {(status === "signed-out" || status === "signed-in") && (
          <Button size="md" onClick={() => openDialog(status === "signed-in" ? "account" : "sign-in")}>
            <Bell size={16} strokeWidth={2.25} /> Email me when it's out
          </Button>
        )}
        <ButtonLink href={GITHUB_URL} external variant="secondary" size="md">
          <GitHubIcon size={16} /> Follow on GitHub
        </ButtonLink>
      </div>
    </Reveal>
  );
}

export function Downloads() {
  const os = useOS();
  const release = useRelease();
  const key = PRIMARY_DOWNLOAD[os];
  const mine = release.status === "ready" && key ? release.files[key] : undefined;
  return (
    <section id="download" aria-labelledby="download-title" className="py-20 sm:py-28">
      <div className="page">
        <Reveal className="max-w-[760px]">
          <h2 id="download-title" className="text-title text-ink">
            Get Lumi.
          </h2>
          <p className="mt-5 text-[19px] leading-relaxed text-muted">
            One download, nothing else to install. Sign in with Google or GitHub and Lumi gets itself ready the first time you open it.
          </p>
        </Reveal>

        {release.status === "ready" ? (
          <Reveal className="mt-10 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
            {mine && (
              <ButtonLink href={mine} size="lg">
                <Download size={18} strokeWidth={2.25} /> Download for {OS_LABEL[os]}
              </ButtonLink>
            )}
            <p className="text-[15px] text-muted">
              Lumi {release.version}, free.{" "}
              <a href={release.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink underline underline-offset-4">
                What's new
              </a>
            </p>
          </Reveal>
        ) : release.status === "none" ? (
          <ComingSoon />
        ) : (
          <div className="mt-12 h-[150px]" aria-hidden />
        )}

        <Reveal className="mt-12 border-t-2 border-ink">
          {PLATFORMS.map((p) => {
            const files = filesFor(p, release);
            const yours = p.os === os;
            return (
              <div key={p.id} data-platform={p.id} className="grid items-center gap-4 border-b-2 border-ink/15 py-6 sm:grid-cols-[1fr_auto]">
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <h3 className="text-[28px] font-extrabold tracking-[-0.02em] [font-stretch:115%]">{p.name}</h3>
                  <p className="text-[15.5px] text-muted">{p.detail}</p>
                  {yours && <span className="rounded-full border-2 border-ink bg-sun px-2.5 text-[12.5px] font-bold">Your computer</span>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {files.length > 0 ? (
                    files.map((f, i) => (
                      <a
                        key={f.key}
                        href={f.href}
                        className={cn(
                          "press inline-flex h-10 items-center gap-1.5 rounded-full border-2 border-ink px-4 text-[14.5px] font-semibold shadow-[3px_3px_0_var(--ink)]",
                          i === 0 && yours ? "bg-sun" : "bg-white",
                        )}
                      >
                        <Download size={14} strokeWidth={2.5} /> {f.label}
                      </a>
                    ))
                  ) : (
                    <Status>{release.status === "loading" ? "Checking…" : "Coming soon"}</Status>
                  )}
                </div>
              </div>
            );
          })}
          <div className="grid items-center gap-4 border-b-2 border-ink/15 py-6 sm:grid-cols-[1fr_auto]">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h3 className="text-[28px] font-extrabold tracking-[-0.02em] [font-stretch:115%]">Chrome</h3>
              <p className="text-[15.5px] text-muted">An extension for your Google Meet tab, paired with the app</p>
            </div>
            <div>
              {CHROME_STORE_URL ? (
                <ButtonLink href={CHROME_STORE_URL} external variant="secondary" size="md">
                  Add to Chrome <ArrowUpRight size={15} strokeWidth={2.25} />
                </ButtonLink>
              ) : (
                <Status>Coming soon</Status>
              )}
            </div>
          </div>
        </Reveal>
        <p className="mt-6 max-w-[720px] text-[15px] leading-relaxed text-muted">{REQUIREMENTS}</p>
      </div>
    </section>
  );
}
