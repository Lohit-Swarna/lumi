import { m } from "motion/react";
import type { ReactNode } from "react";
import { Reveal } from "../components/ui/Reveal";
import { GITHUB_URL } from "../config";
import { link } from "../lib/page";
import { useReducedMotion } from "../lib/useReducedMotion";

/** Keep in step with the app's Help page (apps/dashboard/src/pages/Help.tsx) and docs/support/crash-reports.md. */
export const NEW_PROBLEM_URL = `${GITHUB_URL}/issues/new?template=bug_report.yml`;
export const SECURITY_URL = `${GITHUB_URL}/security/advisories/new`;

const A = ({ href, children, ext }: { href: string; children: ReactNode; ext?: boolean }) => (
  <a
    href={href}
    {...(ext ? { target: "_blank", rel: "noopener noreferrer" } : {})}
    className="text-ink underline decoration-lilac/60 underline-offset-4 hover:text-lilac"
  >
    {children}
  </a>
);

function Section({ id, title, intro, children }: { id: string; title: ReactNode; intro?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-28 px-5 pb-24">
      <div className="mx-auto max-w-[880px]">
        <h2 id={`${id}-title`} className="text-title text-ink">
          {title}
        </h2>
        {intro && <p className="mt-5 max-w-[640px] text-[16px] leading-relaxed text-muted">{intro}</p>}
        <div className="mt-10">{children}</div>
      </div>
    </section>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Reveal className="frame-light">
      <div className="h-full rounded-[21px] bg-[var(--card-bg)] p-7">
        <h3 className="text-[19px] tracking-[-0.025em] text-ink">{title}</h3>
        <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-muted">{children}</div>
      </div>
    </Reveal>
  );
}

const Steps = ({ steps }: { steps: ReactNode[] }) => (
  <ol className="list-decimal space-y-1.5 pl-5 text-ink/85">
    {steps.map((s, i) => (
      <li key={i}>{s}</li>
    ))}
  </ol>
);

const JUMP = [
  ["install", "Install"],
  ["first-start", "The first start"],
  ["problems", "Common problems"],
  ["crashes", "If Lumi crashes"],
  ["report", "Tell us about a problem"],
] as const;

/** Problems people run into, each with what to do. Plain words only: no technology names (noTechWords.test.tsx). */
const PROBLEMS: { q: string; a: ReactNode }[] = [
  {
    q: "Lumi didn't ask to join my meeting",
    a: (
      <Steps
        steps={[
          "Check that Lumi is open: its light waits at the edge of your screen, or its icon is in the menu bar (Mac) or the tray (Windows).",
          "Lumi may be paused for an hour or until tomorrow. Click the light to check.",
          "Lumi joins Google Meet, Microsoft Teams and Zoom. With other meeting apps it listens on your computer instead.",
          "In Lumi's settings, check that joining isn't set to Never for that meeting app.",
        ]}
      />
    ),
  },
  {
    q: "Lumi is waiting to be let in",
    a: (
      <p>
        Lumi joins as its own participant named Lumi, so someone in the meeting has to let it in, the same as any guest. It waits up to 10
        minutes, then gives up and tells you.
      </p>
    ),
  },
  {
    q: "Lumi can't hear anyone, or the notes stay empty",
    a: (
      <Steps
        steps={[
          <>
            <b className="font-medium text-ink">Mac:</b> open System Settings, then Privacy & Security. Under Microphone and under Screen &
            System Audio Recording, turn Lumi on. Then quit Lumi and open it again. Lumi needs the second one to hear the call, and it
            never records your screen.
          </>,
          <>
            <b className="font-medium text-ink">Windows:</b> open Settings, then Privacy & security, then Microphone, and let desktop apps
            use the microphone.
          </>,
          "Make sure the first download finished. In Lumi, open Help and choose Finish the download if it's there.",
        ]}
      />
    ),
  },
  {
    q: "Lumi stopped answering or seems stuck",
    a: (
      <p>
        In Lumi, open Help and choose Restart Lumi. It takes a few seconds, and notes from a meeting in progress are kept. If that doesn't
        help, quit Lumi from its icon in the menu bar or tray and open it again.
      </p>
    ),
  },
  {
    q: "The first download stopped",
    a: (
      <p>
        Lumi picks up where it stopped. Open Lumi, and on the Help page choose Finish the download. Lumi needs about 6 GB of free space,
        once.
      </p>
    ),
  },
  {
    q: "The Chrome extension says it can't find Lumi",
    a: (
      <p>
        Open the Lumi app on the same computer first. The extension connects to it by itself. If it still can't, close Chrome completely
        and open it again.
      </p>
    ),
  },
  {
    q: "Windows says Smart App Control blocked Lumi",
    a: (
      <p>
        Some Windows PCs only open apps with a signature. Signed Windows versions of Lumi are on the way; the{" "}
        <A href={link("code-signing")}>code signing policy</A> says where that stands.
      </p>
    ),
  },
  {
    q: "I want to remove Lumi and everything it kept",
    a: (
      <p>
        In Lumi, open Settings and choose Delete all data. Then uninstall Lumi the way you remove any app. Lumi keeps no audio, and your
        meetings were only ever on your computer.
      </p>
    ),
  },
];

export function HelpPage() {
  const reduced = useReducedMotion();
  const fade = reduced ? {} : { initial: { opacity: 0, y: 20, filter: "blur(8px)" }, animate: { opacity: 1, y: 0, filter: "blur(0px)" }, transition: { duration: 1, ease: [0.22, 1, 0.36, 1] as const } };
  return (
    <>
      <section aria-labelledby="hero-title" className="relative overflow-hidden px-5 pb-16 pt-36 sm:pt-44">
        <div aria-hidden className="spotlight breathe pointer-events-none absolute left-1/2 top-[-320px] h-[900px] w-[1300px] -translate-x-1/2" />
        <m.div {...fade} className="relative mx-auto max-w-[880px] text-center">
          <p className="text-[13px] uppercase tracking-[0.16em] text-muted">Help</p>
          <h1 id="hero-title" className="mx-auto mt-6 text-display text-ink">
            <span className="ink-fade">Get Lumi</span> <em>working.</em>
          </h1>
          <p className="mx-auto mt-7 max-w-[600px] text-[18px] leading-relaxed text-muted">
            Installing, the first start, fixes for common problems, and how to tell us when something breaks.
          </p>
          <nav aria-label="On this page" className="mt-9 flex flex-wrap justify-center gap-2">
            {JUMP.map(([id, label]) => (
              <a key={id} href={`#${id}`} className="rounded-full border border-line px-4 py-1.5 text-[14px] text-ink/85 transition-colors hover:border-lilac/60 hover:text-ink">
                {label}
              </a>
            ))}
          </nav>
        </m.div>
      </section>

      <Section id="install" title={<>Install <em>Lumi.</em></>} intro={<>Get the installer for your computer from the <A href={link("download")}>Download page</A>. Lumi is free, so it isn't in an app store, and your computer may ask you to confirm the first time.</>}>
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Windows">
            <Steps steps={["Open the installer you downloaded.", "If a blue \u201cWindows protected your PC\u201d window appears, choose More info, then Run anyway.", "Follow the installer. Lumi opens when it's done."]} />
          </Card>
          <Card title="Mac">
            <p>
              Pick the right download: open the Apple menu, then About This Mac. If it says Chip and Apple, get the Apple chip version. If it
              says Processor and Intel, get the Intel version.
            </p>
            <Steps
              steps={[
                "Open the file you downloaded and drag Lumi to Applications.",
                "Open Lumi. If your Mac says it can't check Lumi, choose Done.",
                "Open System Settings, then Privacy & Security. Scroll down, choose Open Anyway next to Lumi, and enter your password.",
                "Open Lumi again and choose Open. Your Mac remembers, so this happens once.",
              ]}
            />
          </Card>
          <Card title="Linux">
            <p>
              Use the .deb file on Ubuntu or Debian: open it with your software installer. On other systems, use the AppImage: in its file
              properties, allow it to run as a program, then open it.
            </p>
          </Card>
          <Card title="The Chrome extension">
            <p>
              The extension lets Lumi work with meetings in Chrome. Install the Lumi app first; the extension finds it by itself, with nothing
              to type.
            </p>
          </Card>
        </div>
      </Section>

      <Section id="first-start" title={<>The first <em>start.</em></>} intro="Lumi walks you through a few short screens the first time you open it.">
        <div className="grid gap-4 md:grid-cols-3">
          <Card title="Sign in">
            <p>Use the Google or GitHub account you already have, or carry on without one. Your meetings stay on your computer either way.</p>
          </Card>
          <Card title="One download">
            <p>Lumi downloads what it needs to listen and answer, once. It needs about 6 GB of free space.</p>
          </Card>
          <Card title="Permissions">
            <p>Lumi asks for the microphone, and on a Mac for hearing the call too. It asks for your calendar only if you want it to know your meetings.</p>
          </Card>
        </div>
        <p className="mt-6 max-w-[640px] text-[15px] leading-relaxed text-muted">
          Then Lumi waits at the edge of your screen and asks before it joins your next meeting. Want to see it work first? In Lumi, open
          Help and choose Try a practice meeting.
        </p>
      </Section>

      <Section id="problems" title={<>Common <em>problems.</em></>}>
        <div className="grid gap-4 md:grid-cols-2">
          {PROBLEMS.map((p) => (
            <Card key={p.q} title={p.q}>
              {p.a}
            </Card>
          ))}
        </div>
      </Section>

      <Section
        id="crashes"
        title={<>If Lumi <em>crashes.</em></>}
        intro="Lumi never sends anything about a crash by itself. The first time it closes unexpectedly, it asks whether you'd like to see crash reports."
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="What a report holds">
            <p>Lumi's version, your type of computer and system, and where in Lumi's code it broke.</p>
            <p>Never anything from your meetings: no words, notes, audio, names or links.</p>
          </Card>
          <Card title="You decide">
            <p>
              Lumi shows you the whole report first. You can post it to Lumi's public GitHub page yourself (it's filled in for you), copy it,
              or delete it.
            </p>
            <p>Say no and Lumi keeps no reports. Change your mind any time in Settings, under Privacy & data.</p>
          </Card>
        </div>
      </Section>

      <Section id="report" title={<>Tell us about <em>a problem.</em></>}>
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="From the app">
            <p>In Lumi, open Help and choose Report a problem on GitHub. Your Lumi version and type of computer are filled in for you, and you see everything before you press Submit.</p>
          </Card>
          <Card title="From here">
            <p>
              <A href={NEW_PROBLEM_URL} ext>
                Report a problem on GitHub
              </A>
              . Say what happened, what you expected, and which computer you use. You need a free GitHub account.
            </p>
            <p>Reports there are public, so please leave out meeting notes, names and links.</p>
          </Card>
        </div>
        <p className="mt-6 max-w-[640px] text-[15px] leading-relaxed text-muted">
          Found a security problem? Please{" "}
          <A href={SECURITY_URL} ext>
            report it privately
          </A>{" "}
          instead of in a public report.
        </p>
      </Section>
    </>
  );
}
