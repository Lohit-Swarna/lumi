import { ArrowRight, Laptop, Monitor } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { DESKTOP_DOCS_URL } from "../config";

const APPS = [
  { icon: Laptop, os: "macOS", arch: "Apple Silicon" },
  { icon: Laptop, os: "macOS", arch: "Intel" },
  { icon: Monitor, os: "Windows", arch: "x64" },
];

export function Downloads() {
  return (
    <Section id="downloads" className="border-t border-line">
      <div className="flex flex-col gap-10 lg:flex-row lg:items-end lg:justify-between">
        <SectionHeader id="downloads" eyebrow="Desktop" title="A desktop app for your menu bar.">
          A small Tauri app that shows whether your assistant is running and opens the dashboard. Signed installers are not
          published yet.
        </SectionHeader>
        <Reveal>
          <a
            href={DESKTOP_DOCS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-[14px] text-muted underline-offset-4 hover:text-fg hover:underline"
          >
            Build the desktop app from source <ArrowRight size={14} strokeWidth={1.75} />
          </a>
        </Reveal>
      </div>
      <ul className="mt-12 grid gap-3 sm:grid-cols-3">
        {APPS.map((a, i) => {
          const Icon = a.icon;
          return (
            <Reveal as="li" key={a.os + a.arch} delay={i * 0.05} className="card flex items-center gap-4 p-5">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-line bg-surface-2 text-muted">
                <Icon size={18} strokeWidth={1.75} aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-medium text-fg">{a.os}</div>
                <div className="text-[13px] text-muted">{a.arch}</div>
              </div>
              <Badge>Coming soon</Badge>
            </Reveal>
          );
        })}
      </ul>
      <p className="mt-4 text-[13px] text-faint">Installers are coming soon. Build from source today on macOS, Windows or Linux.</p>
    </Section>
  );
}
