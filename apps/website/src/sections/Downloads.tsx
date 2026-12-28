import { ArrowUpRight, Bell, Cpu, Download, HardDrive, Laptop, MemoryStick, Monitor, Puzzle, RefreshCw, Terminal } from "lucide-react";
import type { ReactNode } from "react";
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
  os: OS | "chrome";
  name: string;
  detail: string;
  icon: ReactNode;
  files: { key: DownloadKey; label: string }[];
}

export const PLATFORMS: Platform[] = [
  {
    id: "mac",
    os: "mac",
    name: "Mac",
    detail: "macOS 13 or later. Apple Silicon or Intel.",
    icon: <Laptop size={18} strokeWidth={1.75} />,
    files: [
      { key: "macArm", label: "Apple Silicon" },
      { key: "macIntel", label: "Intel" },
    ],
  },
  {
    id: "windows",
    os: "windows",
    name: "Windows",
    detail: "Windows 10 and 11, 64-bit.",
    icon: <Monitor size={18} strokeWidth={1.75} />,
    files: [{ key: "windows", label: "Installer" }],
  },
  {
    id: "linux",
    os: "linux",
    name: "Linux",
    detail: "Ubuntu 22.04, Debian 12, Fedora and newer.",
    icon: <Terminal size={18} strokeWidth={1.75} />,
    files: [
      { key: "linuxAppImage", label: "AppImage" },
      { key: "linuxDeb", label: ".deb" },
    ],
  },
];

export const REQUIREMENTS = [
  { icon: Cpu, k: "Computer", v: "A Mac, Windows PC or Linux computer from the last few years" },
  { icon: MemoryStick, k: "Memory", v: "8 GB works, 16 GB is better" },
  { icon: HardDrive, k: "Space", v: "About 6 GB free, for Lumi and what it gets ready the first time" },
  { icon: RefreshCw, k: "Updates", v: "Lumi updates itself and tells you when it did" },
];

function filesFor(p: Platform, release: ReleaseState) {
  if (release.status !== "ready") return [];
  return p.files.flatMap((f) => (release.files[f.key] ? [{ ...f, href: release.files[f.key]! }] : []));
}

function ComingSoon() {
  const { status, openDialog } = useAccount();
  return (
    <Reveal className="mt-12 flex flex-col items-start gap-6 rounded-2xl border border-violet/25 bg-[radial-gradient(80%_120%_at_0%_0%,color-mix(in_oklab,var(--mm-violet)_12%,transparent),transparent_70%)] p-7 sm:flex-row sm:items-center sm:p-8">
      <Mascot size={64} state="thinking" />
      <div className="flex-1">
        <h3 className="text-[19px] font-semibold tracking-[-0.015em] text-fg">The first release is on its way.</h3>
        <p className="mt-1.5 max-w-[560px] text-[15px] leading-relaxed text-muted">
          Lumi is being packaged for Mac, Windows and Linux right now. The buttons below turn on by themselves the moment it's out.
        </p>
      </div>
      <div className="flex w-full flex-col gap-2.5 sm:w-auto">
        {(status === "signed-out" || status === "signed-in") && (
          <Button size="md" onClick={() => openDialog(status === "signed-in" ? "account" : "sign-in")}>
            <Bell size={15} strokeWidth={1.75} /> Email me when it's out
          </Button>
        )}
        <ButtonLink href={GITHUB_URL} external variant="secondary" size="md">
          <GitHubIcon size={15} /> Follow on GitHub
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
    <Section id="download" className="border-t border-line">
      <SectionHeader id="download" eyebrow="Download" title="Get Lumi for your computer.">
        One download, nothing else to install. Sign in with Google or GitHub, and Lumi gets itself ready the first time you open it.
      </SectionHeader>

      {release.status === "ready" ? (
        <Reveal className="mt-10 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          {mine ? (
            <ButtonLink href={mine} size="lg" className="cta-glow">
              <Download size={16} strokeWidth={1.75} /> Download for {OS_LABEL[os]}
            </ButtonLink>
          ) : null}
          <p className="text-[13.5px] text-muted">
            Lumi {release.version}, free.{" "}
            <a href={release.url} target="_blank" rel="noopener noreferrer" className="text-fg underline-offset-4 hover:underline">
              What's new
            </a>
          </p>
        </Reveal>
      ) : release.status === "none" ? (
        <ComingSoon />
      ) : (
        <div className="mt-12 h-[132px]" aria-hidden />
      )}

      <Reveal className="mt-6 grid gap-4 md:grid-cols-3">
        {PLATFORMS.map((p) => {
          const files = filesFor(p, release);
          const yours = p.os === os;
          return (
            <div key={p.id} data-platform={p.id} className={cn("card flex flex-col p-6", yours && "border-line-strong bg-surface-2")}>
              <div className="flex items-start justify-between gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-surface-1 text-fg">{p.icon}</span>
                <div className="flex gap-1.5">
                  {yours && <span className="rounded-full bg-violet-soft px-2 py-0.5 text-[11.5px] font-medium text-violet">Your computer</span>}
                  {release.status === "none" && (
                    <span className="rounded-full border border-line px-2 py-0.5 text-[11.5px] font-medium text-muted">Coming soon</span>
                  )}
                </div>
              </div>
              <h3 className="mt-5 text-[17px] font-semibold tracking-[-0.015em] text-fg">{p.name}</h3>
              <p className="mt-1 text-[14px] text-muted">{p.detail}</p>
              <div className="mt-auto flex flex-wrap gap-2 pt-6">
                {files.length > 0 ? (
                  files.map((f, i) => (
                    <a
                      key={f.key}
                      href={f.href}
                      className={cn(
                        "inline-flex h-9 items-center gap-1.5 rounded-md px-3.5 text-[13.5px] font-medium transition-colors",
                        i === 0 && yours ? "bg-fg text-bg hover:bg-fg/90" : "border border-line bg-surface-1 text-fg hover:border-line-strong",
                      )}
                    >
                      <Download size={13} strokeWidth={2} /> {f.label}
                    </a>
                  ))
                ) : (
                  <span className="inline-flex h-9 items-center rounded-md border border-dashed border-line-strong px-3.5 text-[13.5px] text-faint">
                    {release.status === "loading" ? "Checking…" : "Not out yet"}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </Reveal>

      <div className="mt-4 grid gap-4 md:grid-cols-[2fr_1fr]">
        <Reveal className="card p-6">
          <h3 className="text-[14px] font-medium text-faint">What you need</h3>
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            {REQUIREMENTS.map((r) => (
              <div key={r.k} className="flex items-start gap-3 text-[14px]">
                <r.icon size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-muted" aria-hidden />
                <div>
                  <dt className="text-fg">{r.k}</dt>
                  <dd className="text-muted">{r.v}</dd>
                </div>
              </div>
            ))}
          </dl>
        </Reveal>
        <Reveal delay={0.05} className="card flex flex-col p-6">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-surface-1 text-fg">
            <Puzzle size={18} strokeWidth={1.75} />
          </span>
          <h3 className="mt-5 text-[17px] font-semibold tracking-[-0.015em] text-fg">Chrome extension</h3>
          <p className="mt-1 text-[14px] text-muted">Lumi in your Google Meet tab. It connects to the app by itself.</p>
          <div className="mt-auto pt-6">
            {CHROME_STORE_URL ? (
              <ButtonLink href={CHROME_STORE_URL} external variant="secondary" size="md">
                Add to Chrome <ArrowUpRight size={14} strokeWidth={1.75} />
              </ButtonLink>
            ) : (
              <span className="inline-flex h-9 items-center rounded-md border border-dashed border-line-strong px-3.5 text-[13.5px] text-faint">Coming soon</span>
            )}
          </div>
        </Reveal>
      </div>
    </Section>
  );
}
