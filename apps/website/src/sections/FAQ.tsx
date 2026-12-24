import * as Accordion from "@radix-ui/react-accordion";
import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { ISSUES_URL } from "../config";

const FAQS: { q: string; a: ReactNode }[] = [
  {
    q: "Does Lumi join meetings without asking?",
    a: "Not unless you tell it to. Out of the box Lumi asks \u201cHey, can I join in?\u201d every time, and stays out if you say no or ignore it. You can also let it join on its own, join the meetings on your calendar and ask about the rest, join quietly just to take notes, or never join. Each app can have its own rule, and you can pause Lumi for an hour or until tomorrow.",
  },
  {
    q: "Does anything leave my computer?",
    a: "Your meetings don't. Listening, transcription, answers, translation and notes all happen on your computer, and nothing is recorded to the cloud. Lumi keeps the transcript and the notes, never the audio. The one exception is a question that needs the web: Lumi asks you first, and then only the search words are sent, never audio or the transcript. You can also set web search to Never. The first time you open Lumi it downloads what it needs to work, once.",
  },
  {
    q: "Which meeting apps does it work with?",
    a: "Google Meet, Microsoft Teams and Zoom, and any other meeting app on your computer. Lumi can join Google Meet and Microsoft Teams as a visible participant with its own name. For every other app, Zoom included, it listens on your computer to the call you're in.",
  },
  {
    q: "Does Lumi talk in the meeting?",
    a: "It answers in writing, in the meeting chat, so nobody has to stop talking. If you'd like to hear the answers too, turn on spoken answers in Lumi's settings.",
  },
  {
    q: "What happens when people from outside my company join?",
    a: "Tell Lumi who is on your team, by name or email domain. When an outside guest is in the call, Lumi still takes notes for you but keeps its answers, recaps and docs out of the call. You can also have it stay out of those meetings completely, or treat everyone the same.",
  },
  {
    q: "Can I find something from a meeting last week?",
    a: "Yes. Every meeting gets its own page with the notes, transcript, action items, docs and whiteboards, which you can edit and export. You can also just ask, \u201cwhat did we decide about the venue?\u201d, and Lumi answers from your past meetings and shows where it heard it.",
  },
  {
    q: "Do I need an account?",
    a: "No. There is no sign-up, no login and no email address to give. Download it, open it, done.",
  },
  {
    q: "Is it really free?",
    a: "Yes. Lumi is free and open source, with no paid plan, no trial and no limit on meetings. It runs on your own computer, so there is nothing for us to charge you for.",
  },
  {
    q: "Will other people know Lumi is there?",
    a: (
      <>
        When Lumi joins as a participant, yes: it appears under its own name and says hello in the chat as an AI assistant. When
        it only listens on your computer, nobody else can see it, so tell people you're taking AI notes. Recording and
        consent laws differ between countries and states, and some require everyone's agreement.
      </>
    ),
  },
  {
    q: "Will it run on my computer?",
    a: "Most likely. Lumi needs a Mac or PC from the last few years with 8 GB of memory (16 GB is better) and about 5 GB of free space. It works on macOS, Windows and Linux.",
  },
  {
    q: "Is Lumi affiliated with Google, Microsoft, Zoom or Botato?",
    a: (
      <>
        No. Lumi is an independent open-source project. Questions and bug reports are welcome on{" "}
        <a href={ISSUES_URL} target="_blank" rel="noopener noreferrer" className="text-fg underline underline-offset-4">
          GitHub
        </a>
        .
      </>
    ),
  },
];

export function FAQ() {
  return (
    <Section id="faq" className="border-t border-line">
      <div className="grid gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
        <SectionHeader id="faq" eyebrow="FAQ" title="Questions, answered plainly." />
        <Reveal>
          <Accordion.Root type="single" collapsible className="border-t border-line">
            {FAQS.map((f, i) => (
              <Accordion.Item key={f.q} value={`q${i}`} className="border-b border-line">
                <Accordion.Header asChild>
                  <h3>
                    <Accordion.Trigger className="group flex w-full items-center justify-between gap-6 py-5 text-left text-[16px] font-medium tracking-[-0.01em] text-fg transition-colors hover:text-fg/80">
                      {f.q}
                      <Plus
                        size={17}
                        strokeWidth={1.75}
                        aria-hidden
                        className="shrink-0 text-muted transition-transform duration-200 ease-[var(--mm-ease)] group-data-[state=open]:rotate-45"
                      />
                    </Accordion.Trigger>
                  </h3>
                </Accordion.Header>
                <Accordion.Content className="overflow-hidden text-[15px] leading-relaxed text-muted data-[state=closed]:animate-[accordion-up_200ms_var(--mm-ease)] data-[state=open]:animate-[accordion-down_220ms_var(--mm-ease)]">
                  <div className="max-w-[620px] pb-6 pr-8">{f.a}</div>
                </Accordion.Content>
              </Accordion.Item>
            ))}
          </Accordion.Root>
        </Reveal>
      </div>
    </Section>
  );
}
