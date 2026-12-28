import { Check } from "lucide-react";
import { GitHubIcon } from "../components/GitHubIcon";
import { ButtonLink } from "../components/ui/Button";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { GITHUB_URL } from "../config";
import { DownloadButtons } from "./Hero";

const INCLUDED = [
  "Every feature on this page",
  "No limit on meetings or minutes",
  "No sign-up and no card: use the Google, GitHub, Microsoft or Claude account you have",
  "Automatic updates, free too",
  "Use it at work or at home",
  "The code is public: read it, change it, share it",
];

export function Pricing() {
  return (
    <Section id="pricing" className="overflow-hidden border-t border-line">
      <SectionHeader id="pricing" eyebrow="Pricing" title="Free. Open source." align="center">
        No plans, no trials, no card. Download Lumi, sign in with an account you already have, and it's yours.
      </SectionHeader>
      <Reveal className="mx-auto mt-14 max-w-[880px]">
        <div className="card grid overflow-hidden shadow-[var(--mm-shadow)] md:grid-cols-[1fr_1.2fr]">
          <div className="flex flex-col border-b border-line p-8 sm:p-10 md:border-b-0 md:border-r">
            <h3 className="text-[15px] font-medium text-fg">Lumi</h3>
            <div className="mt-6 flex items-baseline gap-2">
              <span className="text-[56px] font-semibold leading-none tracking-[-0.05em] text-fg">$0</span>
              <span className="text-[15px] text-muted">for everyone, for good</span>
            </div>
            <p className="mt-4 text-[14px] leading-relaxed text-muted">
              It runs on your computer, so there are no servers for us to bill you for.
            </p>
            <div className="mt-8 md:mt-auto md:pt-10">
              <ButtonLink href={GITHUB_URL} external variant="ghost" size="md" className="-ml-3">
                <GitHubIcon size={15} /> See the code on GitHub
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
            <div className="mt-9">
              <DownloadButtons size="md" />
            </div>
          </div>
        </div>
      </Reveal>
    </Section>
  );
}
