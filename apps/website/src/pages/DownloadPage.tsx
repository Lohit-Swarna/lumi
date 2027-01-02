import { m } from "motion/react";
import { Reveal } from "../components/ui/Reveal";
import { link } from "../lib/page";
import { useReducedMotion } from "../lib/useReducedMotion";
import { Downloads } from "../sections/Downloads";
import { FAQ } from "../sections/FAQ";

const STEPS = [
  ["Download and open", "One installer for your Windows PC or Mac. Nothing else to install."],
  ["Sign in", "Use the Google or GitHub account you already have. Lumi gets itself ready the first time."],
  ["Start a call", "Lumi waits at the edge of your screen and asks before it joins your next meeting."],
];

/** What a new, free app runs into the first time, and how to get past it. Keep in step with the code signing policy page. */
const INSTALL_HELP = [
  {
    name: "Mac",
    intro: "Your Mac checks apps from outside the App Store. The first time, it says it can't check Lumi.",
    steps: [
      "Open Lumi once. When the message appears, choose Done.",
      "Open System Settings, then Privacy & Security.",
      "Scroll down to the line about Lumi and choose Open Anyway, then enter your password.",
      "Open Lumi again and choose Open. Your Mac remembers, so this happens only once.",
    ],
  },
  {
    name: "Windows",
    intro: "A new version can show a blue \"Windows protected your PC\" window for its first few days.",
    steps: ["Choose More info.", "Choose Run anyway, and the installer starts."],
  },
];

function InstallHelp() {
  return (
    <section id="install-help" aria-labelledby="install-help-title" className="scroll-mt-28 px-5 pb-32">
      <div className="mx-auto max-w-[1120px]">
        <h2 id="install-help-title" className="text-title text-ink">
          If your computer <em>asks first.</em>
        </h2>
        <p className="mt-6 max-w-[640px] text-[16px] leading-relaxed text-muted">
          Lumi is free, so it isn't in an app store. Your computer may ask you to confirm the first time you open it.{" "}
          <a href={link("code-signing")} className="text-ink underline decoration-lilac/60 underline-offset-4 hover:text-lilac">
            How Lumi is signed
          </a>
        </p>
        <p className="mt-3 max-w-[640px] text-[14.5px] leading-relaxed text-muted">
          Windows code signing: free code signing provided by SignPath.io, certificate by SignPath Foundation. Signed Windows
          installers start once SignPath Foundation accepts Lumi.
        </p>
        <div className="mt-12 grid gap-4 md:grid-cols-2">
          {INSTALL_HELP.map((os) => (
            <Reveal key={os.name} className="frame-light">
              <div className="h-full rounded-[21px] bg-[var(--card-bg)] p-7">
                <h3 className="text-[20px] tracking-[-0.025em]">{os.name}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-muted">{os.intro}</p>
                <ol className="mt-5 list-decimal space-y-2 pl-5 text-[15px] leading-relaxed text-ink/85">
                  {os.steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

export function DownloadPage() {
  const reduced = useReducedMotion();
  const fade = reduced ? {} : { initial: { opacity: 0, y: 20, filter: "blur(8px)" }, animate: { opacity: 1, y: 0, filter: "blur(0px)" }, transition: { duration: 1, ease: [0.22, 1, 0.36, 1] as const } };
  return (
    <>
      <section aria-labelledby="hero-title" className="relative overflow-hidden px-5 pb-16 pt-36 sm:pt-44">
        <div aria-hidden className="spotlight breathe pointer-events-none absolute left-1/2 top-[-320px] h-[900px] w-[1300px] -translate-x-1/2" />
        <m.div {...fade} className="relative mx-auto max-w-[1120px] text-center">
          <p className="text-[13px] uppercase tracking-[0.16em] text-muted">Download</p>
          <h1 id="hero-title" className="mx-auto mt-6 max-w-[900px] text-display text-ink">
            <span className="ink-fade">Get Lumi for</span> <em>your computer.</em>
          </h1>
          <p className="mx-auto mt-7 max-w-[560px] text-[18px] leading-relaxed text-muted sm:text-[20px]">
            Made for Windows and Mac. Free and open source, with no limits on meetings.
          </p>
        </m.div>
      </section>
      <Downloads />
      <InstallHelp />
      <section aria-labelledby="steps-title" className="px-5 pb-32">
        <div className="mx-auto max-w-[1120px]">
          <h2 id="steps-title" className="text-title text-ink">
            Ready in <em>three steps.</em>
          </h2>
          <ol className="mt-12 grid gap-4 md:grid-cols-3">
            {STEPS.map(([t, d], i) => (
              <Reveal as="li" key={t} delay={i * 0.06} className="frame-light">
                <div className="h-full rounded-[21px] bg-[var(--card-bg)] p-7">
                  <span className="font-[family-name:var(--font-serif)] text-[44px] italic leading-none text-lilac">{i + 1}</span>
                  <h3 className="mt-8 text-[20px] tracking-[-0.025em]">{t}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-muted">{d}</p>
                </div>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>
      <FAQ />
    </>
  );
}
