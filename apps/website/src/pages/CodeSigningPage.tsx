import { m } from "motion/react";
import type { ReactNode } from "react";
import { GITHUB_URL } from "../config";
import { link } from "../lib/page";
import { useReducedMotion } from "../lib/useReducedMotion";

/**
 * Lumi's code signing policy. SignPath Foundation signs open source projects for free and asks each
 * project's website to say who signs, who approves, and what the program sends over the internet
 * (https://signpath.org/terms). Keep SIGNING_LIVE false until the first signed release is out.
 */
export const SIGNING_LIVE = false;

const ROLES = [
  ["Authors and reviewers", "Lohit Swarna"],
  ["Approvers", "Lohit Swarna"],
];

const SENDS = [
  ["The first time it opens", "Lumi downloads what it needs to work, once."],
  ["New versions", "Lumi checks this project's releases for a newer version and updates itself."],
  ["A web search", "Only the search words, and only after you say yes. You can switch web search off."],
  ["Signing in", "Only when you choose to, with the account you pick."],
  ["Your meetings and notes", "Never. They stay on your computer."],
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="px-5 pb-20">
      <div className="mx-auto max-w-[800px]">
        <h2 id={id} className="text-[26px] tracking-[-0.03em] text-ink">
          {title}
        </h2>
        <div className="mt-5 space-y-4 text-[16px] leading-relaxed text-muted">{children}</div>
      </div>
    </section>
  );
}

const A = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className="text-ink underline decoration-lilac/60 underline-offset-4 hover:text-lilac">
    {children}
  </a>
);

export function CodeSigningPage() {
  const reduced = useReducedMotion();
  const fade = reduced ? {} : { initial: { opacity: 0, y: 20, filter: "blur(8px)" }, animate: { opacity: 1, y: 0, filter: "blur(0px)" }, transition: { duration: 1, ease: [0.22, 1, 0.36, 1] as const } };
  return (
    <>
      <section aria-labelledby="hero-title" className="relative overflow-hidden px-5 pb-20 pt-36 sm:pt-44">
        <div aria-hidden className="spotlight breathe pointer-events-none absolute left-1/2 top-[-320px] h-[900px] w-[1300px] -translate-x-1/2" />
        <m.div {...fade} className="relative mx-auto max-w-[800px] text-center">
          <p className="text-[13px] uppercase tracking-[0.16em] text-muted">Code signing policy</p>
          <h1 id="hero-title" className="mx-auto mt-6 text-display text-ink">
            <span className="ink-fade">How Lumi is</span> <em>signed.</em>
          </h1>
          <p className="mx-auto mt-7 max-w-[600px] text-[18px] leading-relaxed text-muted">
            A signature tells your computer who made a program and that nobody changed it on the way to you.
          </p>
        </m.div>
      </section>

      <Section id="windows-title" title="Windows">
        <p>
          Free code signing provided by <A href="https://signpath.io">SignPath.io</A>, certificate by{" "}
          <A href="https://signpath.org">SignPath Foundation</A>.
        </p>
        {!SIGNING_LIVE && (
          <p>
            Lumi has applied for this free signing for open source projects. Signed Windows releases start once SignPath Foundation
            accepts Lumi; until then the Windows installer is not signed.
          </p>
        )}
        <p>
          What gets signed: Lumi's own programs and its two installers. They are built from the public code on{" "}
          <A href={GITHUB_URL}>GitHub</A> by an automated build, and a person approves every release before it is signed. Other open
          source programs that come with Lumi keep their own makers' signatures.
        </p>
        <p>Windows shows SignPath Foundation as the publisher.</p>
      </Section>

      <Section id="mac-title" title="Mac">
        <p>
          Lumi for Mac is signed on this project's own build, without an Apple certificate. The first time you open it, your Mac asks
          you to allow it. The <a href={link("download", "install-help")} className="text-ink underline decoration-lilac/60 underline-offset-4 hover:text-lilac">Download page</a> has the steps.
        </p>
      </Section>

      <Section id="team-title" title="Team">
        <dl className="border-t border-line">
          {ROLES.map(([k, v]) => (
            <div key={k} className="grid gap-1 border-b border-line py-4 sm:grid-cols-[1fr_1.4fr]">
              <dt className="text-ink">{k}</dt>
              <dd>
                <A href="https://github.com/Lohit-Swarna">{v}</A>
              </dd>
            </div>
          ))}
        </dl>
        <p>Everyone on the team signs in with two-factor sign-in on GitHub and on SignPath.</p>
      </Section>

      <Section id="privacy-title" title="Privacy">
        <p>
          Lumi doesn't send anything about you or your meetings to other computers unless you ask it to. It goes online on its own
          only for the first two things below.
        </p>
        <dl className="border-t border-line">
          {SENDS.map(([k, v]) => (
            <div key={k} className="grid gap-1 border-b border-line py-4 sm:grid-cols-[1fr_1.4fr]">
              <dt className="text-ink">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p>
          Installing Lumi adds it to your apps and lets Lumi's browser extension talk to it. Starting Lumi when you sign in to your
          computer is a setting you choose. Uninstalling removes Lumi. More on the{" "}
          <a href={link("privacy")} className="text-ink underline decoration-lilac/60 underline-offset-4 hover:text-lilac">
            Privacy page
          </a>
          .
        </p>
      </Section>
    </>
  );
}
