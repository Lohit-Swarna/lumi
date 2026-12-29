import { ArrowUpRight, Bell, Download } from "lucide-react";
import { GitHubIcon } from "../components/GitHubIcon";
import { Mascot } from "../components/Mascot";
import { Button, ButtonLink } from "../components/ui/Button";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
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
  return <span className="inline-flex h-10 w-fit items-center rounded-full border border-dashed border-white/20 px-4 text-[14px] text-muted">{children}</span>;
}

function FileLinks({ files, yours }: { files: { key: string; label: string; href: string }[]; yours: boolean }) {
  return (
    <div className="flex flex-wrap gap-2">
      {files.map((f, i) => (
        <a
          key={f.key}
          href={f.href}
          className={cn(
            "inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[14.5px] font-medium transition-colors",
            i === 0 && yours ? "bg-ink text-paper hover:bg-white" : "glass hover:bg-white/10",
          )}
        >
          <Download size={14} strokeWidth={2} /> {f.label}
        </a>
      ))}
    </div>
  );
}

function ComingSoon() {
  const { status, openDialog } = useAccount();
  return (
    <Reveal className="relative flex flex-col items-start gap-6 overflow-hidden border-t border-line p-5 sm:flex-row sm:items-center sm:p-10">
      <div aria-hidden className="spotlight pointer-events-none absolute -left-40 top-1/2 h-[520px] w-[520px] -translate-y-1/2" />
      <div className="lumi-glow relative shrink-0">
        <Mascot size={70} state="idle" />
      </div>
      <div className="relative flex-1">
        <h3 className="serif text-[34px] leading-tight">The first release is almost here.</h3>
        <p className="mt-2 max-w-[560px] text-[16px] leading-relaxed text-muted">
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
    </Reveal>
  );
}

export function Downloads() {
  const os = useOS();
  const release = useRelease();
  const key = PRIMARY_DOWNLOAD[os];
  const mine = release.status === "ready" && key ? release.files[key] : undefined;
  const [main, extra] = [PLATFORMS.filter((p) => p.os !== "linux"), PLATFORMS.filter((p) => p.os === "linux")];
  return (
    <Section id="download">
      <SectionHeader id="download" eyebrow="Download" title={<>Get Lumi for <em>your computer.</em></>}>
        Made for Windows and Mac. One download, nothing else to install. Sign in with Google or GitHub and Lumi gets itself
        ready the first time you open it.
      </SectionHeader>

      {os === "mobile" && (
        <p className="border-t border-line bg-white/[0.03] px-5 py-5 text-[16px] leading-relaxed sm:px-10">
          You're on a phone or tablet. Lumi runs on Windows and Mac computers, so open this page there to install it.
        </p>
      )}

      {release.status === "ready" ? (
        <Reveal className="flex flex-col items-start gap-4 border-t border-line px-5 py-8 sm:flex-row sm:items-center sm:px-10">
          {mine && (
            <ButtonLink href={mine} size="lg">
              <Download size={18} strokeWidth={2} /> Download for {OS_LABEL[os]}
            </ButtonLink>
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
        <div className="h-[150px] border-t border-line" aria-hidden />
      )}

      <div className="grid border-t border-line md:grid-cols-2">
        {main.map((p, i) => {
          const files = filesFor(p, release);
          const yours = p.os === os;
          return (
            <Reveal key={p.id} delay={i * 0.06} className={cn("flex min-h-[260px] flex-col justify-between gap-10 border-b border-line p-5 sm:p-10 md:border-b-0", i === 0 && "md:border-r")}>
              <div data-platform={p.id} className="flex h-full flex-col justify-between gap-10">
                <div>
                  <div className="flex items-center gap-3">
                    <h3 className="serif text-[clamp(3rem,2rem+2.6vw,4.5rem)] leading-none">{p.name}</h3>
                    {yours && <span className="rounded-full bg-lilac px-2.5 py-0.5 text-[12.5px] font-medium text-paper">Your computer</span>}
                  </div>
                  <p className="mt-3 text-[15.5px] text-muted">{p.detail}</p>
                </div>
                {files.length > 0 ? <FileLinks files={files} yours={yours} /> : <Status>{release.status === "loading" ? "Checking…" : "Coming soon"}</Status>}
              </div>
            </Reveal>
          );
        })}
      </div>

      <div className="border-t border-line">
        {extra.map((p) => {
          const files = filesFor(p, release);
          return (
            <div key={p.id} data-platform={p.id} className="grid items-center gap-4 border-b border-line px-5 py-6 sm:grid-cols-[1fr_auto] sm:px-10">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <h3 className="text-[22px] tracking-[-0.02em]">Also on {p.name}</h3>
                <p className="text-[15px] text-muted">{p.detail}</p>
              </div>
              {files.length > 0 ? <FileLinks files={files} yours={p.os === os} /> : <Status>{release.status === "loading" ? "Checking…" : "Coming soon"}</Status>}
            </div>
          );
        })}
        <div className="grid items-center gap-4 border-b border-line px-5 py-6 sm:grid-cols-[1fr_auto] sm:px-10">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h3 className="text-[22px] tracking-[-0.02em]">Chrome extension</h3>
            <p className="text-[15px] text-muted">For your Google Meet tab, paired with the app</p>
          </div>
          <div>
            {CHROME_STORE_URL ? (
              <ButtonLink href={CHROME_STORE_URL} external variant="secondary" size="md">
                Add to Chrome <ArrowUpRight size={15} strokeWidth={2} />
              </ButtonLink>
            ) : (
              <Status>Coming soon</Status>
            )}
          </div>
        </div>
        <p className="px-5 py-6 text-[15px] leading-relaxed text-muted sm:px-10">{REQUIREMENTS}</p>
      </div>
    </Section>
  );
}
