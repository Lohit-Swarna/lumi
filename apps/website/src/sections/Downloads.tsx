import { ArrowUpRight, Bell, Download, Laptop, Monitor, Puzzle, Terminal } from "lucide-react";
import { GitHubIcon } from "../components/GitHubIcon";
import { Mascot } from "../components/Mascot";
import { DownloadLink } from "../components/DownloadLink";
import { Button, ButtonLink, buttonClass } from "../components/ui/Button";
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
  { id: "windows", os: "windows", name: "Windows", detail: "Windows 10 and 11, 64-bit", files: [{ key: "windows", label: "Installer" }] },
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

export const REQUIREMENTS = "A Windows PC or Mac from the last few years with 8 GB of memory (16 GB is better) and about 6 GB free. Lumi updates itself.";

function filesFor(p: Platform, release: ReleaseState) {
  if (release.status !== "ready") return [];
  return p.files.flatMap((f) => (release.files[f.key] ? [{ ...f, href: release.files[f.key]! }] : []));
}

function Status({ children }: { children: string }) {
  return <span className="inline-flex h-11 w-fit items-center rounded-full border border-dashed border-fx/20 px-5 text-[14px] text-muted">{children}</span>;
}

function FileLinks({ files, yours }: { files: { key: string; label: string; href: string }[]; yours: boolean }) {
  return (
    <div className="flex flex-wrap gap-2">
      {files.map((f, i) => (
        <DownloadLink
          key={f.key}
          href={f.href}
          className={cn(
            "inline-flex h-11 items-center gap-2 rounded-full px-5 text-[14.5px] font-medium transition-colors",
            i === 0 && yours ? "bg-ink text-paper hover:bg-ink/90" : "glass hover:bg-fx/10",
          )}
        >
          <Download size={15} strokeWidth={2} /> {f.label}
        </DownloadLink>
      ))}
    </div>
  );
}

function ComingSoon() {
  const { status, openDialog } = useAccount();
  return (
    <Reveal className="frame-light">
      <div className="relative flex flex-col items-start gap-6 overflow-hidden rounded-[11px] bg-[var(--card-bg)] p-7 sm:flex-row sm:items-center sm:p-9">
        <div aria-hidden className="spotlight pointer-events-none absolute -left-40 top-1/2 h-[520px] w-[520px] -translate-y-1/2" />
        <div className="lumi-glow relative shrink-0">
          <Mascot size={64} state="idle" />
        </div>
        <div className="relative flex-1">
          <h2 className="text-[24px] leading-tight tracking-[-0.03em]">The first release is almost here.</h2>
          <p className="mt-2 max-w-[540px] text-[15.5px] leading-relaxed text-muted">
            Lumi is being packaged for Windows and Mac, with Linux alongside. The buttons below switch on by themselves the moment it's out.
          </p>
        </div>
        <div className="relative flex w-full flex-col gap-2.5 sm:w-auto">
          {(status === "signed-out" || status === "signed-in") && (
            <Button size="md" onClick={() => openDialog(status === "signed-in" ? "account" : "sign-in")}>
              <Bell size={16} strokeWidth={2} /> Email me when it's out
            </Button>
          )}
          <ButtonLink href={GITHUB_URL} external variant="secondary" size="md">
            <GitHubIcon size={16} /> Follow on GitHub
          </ButtonLink>
        </div>
      </div>
    </Reveal>
  );
}

const ICON = { windows: Monitor, mac: Laptop, linux: Terminal } as const;

export function Downloads() {
  const os = useOS();
  const release = useRelease();
  const key = PRIMARY_DOWNLOAD[os];
  const mine = release.status === "ready" && key ? release.files[key] : undefined;
  const main = PLATFORMS.filter((p) => p.os !== "linux");
  const extra = PLATFORMS.filter((p) => p.os === "linux");
  return (
    <section id="download" aria-label="Downloads" className="px-5 pb-28">
      <div className="mx-auto max-w-[1120px] space-y-4">
        {os === "mobile" && (
          <p className="glass rounded-2xl px-5 py-4 text-[15.5px] leading-relaxed">
            You're on a phone or tablet. Lumi runs on Windows and Mac computers, so open this page there to install it.
          </p>
        )}
        {release.status === "ready" ? (
          <Reveal className="flex flex-col items-start gap-4 py-2 sm:flex-row sm:items-center">
            {mine && (
              <DownloadLink href={mine} className={buttonClass("primary", "lg")}>
                <Download size={18} strokeWidth={2} /> Download for {OS_LABEL[os]}
              </DownloadLink>
            )}
            <p className="text-[15px] text-muted">
              Lumi {release.version}, free.{" "}
              <a href={release.url} target="_blank" rel="noopener noreferrer" className="text-ink underline underline-offset-4">
                What's new
              </a>
            </p>
          </Reveal>
        ) : release.status === "none" ? (
          <ComingSoon />
        ) : (
          <div className="h-[140px]" aria-hidden />
        )}

        <div className="grid gap-4 md:grid-cols-2">
          {main.map((p, i) => {
            const files = filesFor(p, release);
            const yours = p.os === os;
            const Icon = ICON[p.os as "windows" | "mac"];
            return (
              <Reveal key={p.id} delay={i * 0.06} className="frame-light">
                <div data-platform={p.id} className="flex h-[300px] flex-col justify-between rounded-[11px] bg-[var(--card-bg)] p-7 sm:p-9">
                  <div className="flex items-center justify-between">
                    <Icon size={26} strokeWidth={1.25} className="text-ink/80" />
                    {yours && <span className="rounded-full bg-lilac px-2.5 py-0.5 text-[12.5px] font-medium text-paper">Your computer</span>}
                  </div>
                  <div>
                    <h2 className="text-[clamp(2.4rem,1.6rem+2vw,3.6rem)] leading-none tracking-[-0.05em]">{p.name}</h2>
                    <p className="mt-3 text-[15px] text-muted">{p.detail}</p>
                    <div className="mt-6">
                      {files.length > 0 ? <FileLinks files={files} yours={yours} /> : <Status>{release.status === "loading" ? "Checking…" : "Coming soon"}</Status>}
                    </div>
                  </div>
                </div>
              </Reveal>
            );
          })}
        </div>

        <div className="frame-light">
          <div className="divide-y divide-fx/[0.07] rounded-[11px] bg-[var(--card-bg)]">
            {extra.map((p) => {
              const files = filesFor(p, release);
              return (
                <div key={p.id} data-platform={p.id} className="flex flex-col gap-4 px-7 py-6 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4">
                    <Terminal size={20} strokeWidth={1.5} className="text-muted" />
                    <div>
                      <h2 className="text-[18px] tracking-[-0.02em]">Also on {p.name}</h2>
                      <p className="text-[14px] text-muted">{p.detail}</p>
                    </div>
                  </div>
                  {files.length > 0 ? <FileLinks files={files} yours={p.os === os} /> : <Status>{release.status === "loading" ? "Checking…" : "Coming soon"}</Status>}
                </div>
              );
            })}
            <div className="flex flex-col gap-4 px-7 py-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <Puzzle size={20} strokeWidth={1.5} className="text-muted" />
                <div>
                  <h2 className="text-[18px] tracking-[-0.02em]">Chrome extension</h2>
                  <p className="text-[14px] text-muted">For your Google Meet tab, paired with the app</p>
                </div>
              </div>
              {CHROME_STORE_URL ? (
                <ButtonLink href={CHROME_STORE_URL} external variant="secondary" size="md">
                  Add to Chrome <ArrowUpRight size={15} strokeWidth={2} />
                </ButtonLink>
              ) : (
                <Status>Coming soon</Status>
              )}
            </div>
          </div>
        </div>
        <p className="pt-2 text-[14.5px] leading-relaxed text-muted">{REQUIREMENTS}</p>
      </div>
    </section>
  );
}
