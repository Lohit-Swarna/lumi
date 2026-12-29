import * as Accordion from "@radix-ui/react-accordion";
import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { ISSUES_URL } from "../config";

const FAQS: { q: string; a: ReactNode }[] = [
  {
    q: "Does Lumi join meetings without asking?",
    a: "Not unless you tell it to. Out of the box Lumi asks \u201cHey, can I join in?\u201d every time, and stays out if you say no or ignore it. You can also let it join on its own, join only the meetings on your calendar, join quietly just to take notes, or never join. Each meeting app can have its own rule, and you can pause Lumi for an hour or until tomorrow.",
  },
  {
    q: "Does anything leave my computer?",
    a: "Your meetings don't. Listening, transcripts, answers, translation and notes all happen on your computer, and Lumi keeps the words, never the audio. The one exception is a question that needs the web: Lumi asks you first, and then only the search words are sent. You can also switch web search off. The first time you open Lumi it downloads what it needs to work, once.",
  },
  {
    q: "Which meeting apps does it work with?",
    a: "Google Meet, Microsoft Teams and Zoom, where Lumi joins as its own participant named Lumi. With any other meeting app, it listens to the call on your computer instead.",
  },
  {
    q: "Will other people know Lumi is there?",
    a: "When Lumi joins as a participant, yes: it appears under its own name and says hello in the chat as an AI assistant. When it only listens on your computer, nobody else can see it, so let people know you're taking AI notes. Recording and consent laws differ between places, and some require everyone's agreement.",
  },
  {
    q: "What happens when people from outside my company join?",
    a: "Tell Lumi who is on your team, by name or email domain. When an outside guest is in the call, Lumi still takes notes for you but keeps its answers, recaps and docs out of the call. You can also have it stay out of those meetings completely.",
  },
  {
    q: "Can someone in the call make Lumi stop?",
    a: "Yes. Anyone can say \u201cLumi, stop listening\u201d (or type /stop in the chat). Lumi stops at once, says so in the chat and leaves. You can bring it back from the orb whenever you like.",
  },
  {
    q: "Do I need an account?",
    a: "In the app, you sign in with the Google or GitHub account you already have, so there's nothing new to sign up for. Your meetings and notes still stay on your computer. Signing in on this website is optional: it lets us email you about new releases, and you can delete it at any time.",
  },
  {
    q: "Is it really free?",
    a: "Yes. Lumi is free and open source, with no paid plan, no trial and no limit on meetings. It runs on your own computer, so there's nothing to charge you for.",
  },
  {
    q: "Will it run on my computer?",
    a: "Most likely. Lumi is made for Windows PCs and Macs from the last few years, with 8 GB of memory (16 GB is better) and about 6 GB of free space. On a Mac it needs macOS 13 or later. There's a Linux version too.",
  },
  {
    q: "Is there a phone app?",
    a: "Not yet. Lumi needs a computer to join calls, listen and show things on your screen, so it's made for Windows and Mac first. Open this page on your computer to get it.",
  },
  {
    q: "When can I download it?",
    a: (
      <>
        Lumi's first release for Windows and Mac, with Linux alongside, is coming soon. This page lights up its download buttons the moment
        it's out. Questions and bug reports are welcome on{" "}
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
    <Section id="faq">
      <div className="grid lg:grid-cols-[0.8fr_1.2fr]">
        <div className="border-b border-line lg:border-b-0 lg:border-r">
          <SectionHeader id="faq" eyebrow="FAQ" title={<>Good <em>questions.</em></>} className="lg:sticky lg:top-[52px] lg:pt-14" />
        </div>
        <Reveal>
          <Accordion.Root type="single" collapsible>
            {FAQS.map((f, i) => (
              <Accordion.Item key={f.q} value={`q${i}`} className="border-b border-line last:border-b-0">
                <Accordion.Header asChild>
                  <h3>
                    <Accordion.Trigger className="group flex w-full items-center justify-between gap-6 px-5 py-6 text-left text-[18px] tracking-[-0.015em] text-ink transition-colors hover:bg-white/[0.025] sm:px-10">
                      {f.q}
                      <Plus
                        size={18}
                        strokeWidth={1.5}
                        aria-hidden
                        className="shrink-0 text-ink transition-transform duration-200 ease-[var(--mm-ease)] group-data-[state=open]:rotate-45"
                      />
                    </Accordion.Trigger>
                  </h3>
                </Accordion.Header>
                <Accordion.Content className="overflow-hidden text-[16px] leading-relaxed text-muted data-[state=closed]:animate-[accordion-up_200ms_var(--mm-ease)] data-[state=open]:animate-[accordion-down_220ms_var(--mm-ease)]">
                  <div className="max-w-[640px] px-5 pb-7 sm:px-10">{f.a}</div>
                </Accordion.Content>
              </Accordion.Item>
            ))}
          </Accordion.Root>
        </Reveal>
      </div>
    </Section>
  );
}
