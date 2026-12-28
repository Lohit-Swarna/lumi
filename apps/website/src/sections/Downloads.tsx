import { ArrowUpRight, Cpu, Download, HardDrive, Laptop, MemoryStick, Puzzle, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { ButtonLink } from "../components/ui/Button";
import { DOWNLOAD_URLS, type DownloadKey } from "../config";
import { cn } from "../lib/cn";
import { OS_LABEL, primaryDownload, type OS } from "../lib/os";
import { useOS } from "../lib/useOS";

interface Platform {
  id: string;
  os: OS | "chrome";
  name: string;
  detail: string;
  icon: ReactNode;
  files: { key: DownloadKey; label: string }[];
}

const PLATFORMS: Platform[] = [
  {
    id: "mac-arm",
    os: "mac",
    name: "Mac",
    detail: "Apple Silicon (M1 and newer), macOS 13 or later",
    icon: <Laptop size={18} strokeWidth={1.75} />,
    files: [{ key: "macArm", label: "Download .dmg" }],
  },
  {
    id: "mac-intel",
    os: "mac",
    name: "Mac",
    detail: "Intel processor, macOS 13 or later",
    icon: <Laptop size={18} strokeWidth={1.75} />,
    files: [{ key: "macIntel", label: "Download .dmg" }],
  },
  {
    id: "windows",
    os: "windows",
    name: "Windows",
    detail: "Windows 10 and 11, 64-bit",
    icon: <Laptop size={18} strokeWidth={1.75} />,
    files: [{ key: "windows", label: "Download installer" }],
  },
  {
    id: "linux",
    os: "linux",
    name: "Linux",
    detail: "Ubuntu 22.04, Debian 12, Fedora and newer, 64-bit",
    icon: <Laptop size={18} strokeWidth={1.75} />,
    files: [
      { key: "linuxDeb", label: ".deb" },
      { key: "linuxAppImage", label: "AppImage" },
    ],
  },
  {
    id: "chrome",
    os: "chrome",
    name: "Chrome extension",
    detail: "Lumi in your Google Meet tab. It connects to the app by itself",
    icon: <Puzzle size={18} strokeWidth={1.75} />,
    files: [{ key: "chrome", label: "Add to Chrome" }],
  },
];

export const REQUIREMENTS = [
  { icon: Cpu, k: "Computer", v: "A Mac, Windows PC or Linux computer from the last few years" },
  { icon: MemoryStick, k: "Memory", v: "8 GB works, 16 GB is better" },
  { icon: HardDrive, k: "Space", v: "About 6 GB free, for Lumi and what it downloads the first time" },
  { icon: RefreshCw, k: "Updates", v: "Automatic. Lumi updates itself and tells you when it did" },
];

function FileLink({ href, label, primary }: { href: string; label: string; primary: boolean }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-sm px-3 text-[13px] font-medium transition-colors duration-150",
        primary ? "bg-fg text-bg hover:bg-fg/90" : "border border-line bg-surface-2 text-fg hover:border-line-strong hover:bg-surface-3",
      )}
    >
      {label.startsWith("Download") ? <Download size={13} strokeWidth={2} /> : null}
      {label}
      {!label.startsWith("Download") && <ArrowUpRight size={13} strokeWidth={1.75} className="text-muted" />}
    </a>
  );
}

/** The big button for the visitor's own system, straight to the newest installer. */
function PrimaryDownload({ os }: { os: OS }) {
  const p = primaryDownload(os, DOWNLOAD_URLS);
  const known = os === "mac" || os === "windows" || os === "linux";
  return (
    <Reveal className="mt-10 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
      <ButtonLink href={p.href} size="lg" data-os={os}>
        <Download size={16} strokeWidth={1.75} />
        {p.label}
      </ButtonLink>
      <p className="text-[13px] text-muted">
        {known ? `Free. The newest version for ${OS_LABEL[os]}${os === "mac" ? " with Apple Silicon" : ""}.` : "Free. Pick your computer below."}{" "}
        {known && "Something else? All versions are below."}
      </p>
    </Reveal>
  );
}

export function Downloads() {
  const os = useOS();
  // the first card of the visitor's system is marked as theirs (Apple Silicon for Macs)
  const mine = PLATFORMS.find((p) => p.os === os)?.id;
  return (
    <Section id="download" className="border-t border-line">
      <SectionHeader id="download" eyebrow="Download" title="Get Lumi for your computer.">
        One download, nothing else to install. Sign in with Google, GitHub, Microsoft or Claude, and Lumi sets itself up the
        first time you open it. It works on Mac, Windows and Linux, and keeps itself up to date.
      </SectionHeader>

      <PrimaryDownload os={os} />

      <Reveal className="mt-14 grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
        {PLATFORMS.map((p) => {
          const available = p.files.filter((f) => DOWNLOAD_URLS[f.key]);
          const soon = available.length === 0;
          return (
            <div key={p.id} data-platform={p.id} className={cn("flex flex-col bg-bg p-6", p.id === mine && "bg-surface-1")}>
              <div className="flex items-start justify-between gap-3">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-sm border border-line bg-surface-1 text-muted">
                  {p.icon}
                </span>
                <div className="flex gap-1.5">
                  {p.id === mine && (
                    <span className="rounded-[4px] border border-violet/30 bg-violet-soft px-1.5 py-0.5 text-[11px] font-medium text-violet">
                      Your system
                    </span>
                  )}
                  {soon && (
                    <span className="rounded-[4px] border border-line bg-surface-2 px-1.5 py-0.5 text-[11px] font-medium text-muted">
                      Coming soon
                    </span>
                  )}
                </div>
              </div>
              <h3 className="mt-5 text-[16px] font-semibold tracking-[-0.015em] text-fg">{p.name}</h3>
              <p className="mt-1 text-[13.5px] text-muted">{p.detail}</p>
              <div className="mt-6 flex flex-wrap gap-2 pt-1 sm:mt-auto sm:pt-6">
                {soon ? (
                  <span className="inline-flex h-8 items-center rounded-sm border border-dashed border-line-strong px-3 text-[13px] text-faint">
                    Not available yet
                  </span>
                ) : (
                  available.map((f, i) => (
                    <FileLink key={f.key} href={DOWNLOAD_URLS[f.key]} label={f.label} primary={i === 0 && p.id === mine} />
                  ))
                )}
              </div>
            </div>
          );
        })}
        <div className="flex flex-col justify-between bg-bg p-6">
          <div>
            <h3 className="text-[13px] font-medium text-faint">What you need</h3>
            <dl className="mt-4 space-y-3">
              {REQUIREMENTS.map((r) => {
                const Icon = r.icon;
                return (
                  <div key={r.k} className="flex items-start gap-3 text-[13.5px]">
                    <Icon size={15} strokeWidth={1.75} className="mt-0.5 shrink-0 text-muted" aria-hidden />
                    <div>
                      <dt className="text-fg">{r.k}</dt>
                      <dd className="text-muted">{r.v}</dd>
                    </div>
                  </div>
                );
              })}
            </dl>
          </div>
          <p className="mt-6 text-[12.5px] leading-relaxed text-faint">
            On first launch Lumi downloads what it needs, once. After that it works offline, except for answers that need the web.
          </p>
        </div>
      </Reveal>
    </Section>
  );
}
