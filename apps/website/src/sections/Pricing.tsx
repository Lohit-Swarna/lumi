import { ArrowRight, Check } from "lucide-react";
import { GitHubIcon } from "../components/GitHubIcon";
import { ButtonLink } from "../components/ui/Button";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { GITHUB_URL, LICENSE_URL } from "../config";

const INCLUDED = [
  "Every feature on this page, no limits on meetings or minutes",
  "Dashboard, Chrome extension and AI participant",
  "Live transcription, answers with sources, translation, minutes",
  "Use it commercially, modify it, redistribute it",
  "Your data on your hardware, exportable at any time",
  "Community support through GitHub issues",
];

export function Pricing() {
  return (
    <Section id="pricing" className="border-t border-line overflow-hidden">
      {/* glow 2 of 2 on the page */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[520px] w-[900px] -translate-x-1/2 -translate-y-1/3 rounded-full opacity-60 blur-3xl"
        style={{ background: "radial-gradient(closest-side, color-mix(in oklab, var(--mm-violet) 14%, transparent), transparent)" }}
      />
      <SectionHeader id="pricing" eyebrow="Pricing" title="One plan. It costs nothing." align="center">
        MeetMind AI is free and open source under the Apache-2.0 license. There is no hosted tier, no seat price and no
        usage meter.
      </SectionHeader>
      <Reveal className="mx-auto mt-14 max-w-[880px]">
        <div className="card grid overflow-hidden shadow-[var(--mm-shadow)] md:grid-cols-[1fr_1.25fr]">
          <div className="flex flex-col border-b border-line p-8 md:border-b-0 md:border-r sm:p-10">
            <h3 className="text-[15px] font-medium text-fg">Self-hosted</h3>
            <div className="mt-6 flex items-baseline gap-2">
              <span className="text-[56px] font-semibold leading-none tracking-[-0.05em] text-fg">$0</span>
              <span className="text-[15px] text-muted">forever</span>
            </div>
            <p className="mt-4 text-[14px] leading-relaxed text-muted">
              You pay only for your own hardware and electricity. No account, no credit card.
            </p>
            <dl className="mt-8 space-y-2.5 border-t border-line pt-6 text-[13px]">
              {[
                ["Runs on", "Linux, macOS, Windows"],
                ["Needs", "Docker, 8 GB RAM"],
                ["License", "Apache-2.0"],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-faint">{k}</dt>
                  <dd className="text-right text-muted">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-8 flex flex-col gap-2.5 md:mt-auto md:pt-10">
              <ButtonLink href="#install" size="lg" className="w-full">
                Install MeetMind AI <ArrowRight size={16} strokeWidth={1.75} />
              </ButtonLink>
              <ButtonLink href={GITHUB_URL} external variant="secondary" size="lg" className="w-full">
                <GitHubIcon size={15} /> Star on GitHub
              </ButtonLink>
            </div>
          </div>
          <div className="p-8 sm:p-10">
            <h4 className="text-[13px] font-medium text-faint">Included</h4>
            <ul className="mt-5 space-y-3.5">
              {INCLUDED.map((i) => (
                <li key={i} className="flex gap-3 text-[14.5px] text-fg">
                  <Check size={17} strokeWidth={1.75} className="mt-0.5 shrink-0 text-violet" />
                  {i}
                </li>
              ))}
            </ul>
            <p className="mt-8 border-t border-line pt-5 text-[12.5px] leading-relaxed text-faint">
              Code under{" "}
              <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer" className="text-muted underline underline-offset-4 hover:text-fg">
                Apache-2.0
              </a>
              . Default models and components use permissive licenses; see the technology list below.
            </p>
          </div>
        </div>
      </Reveal>
    </Section>
  );
}
