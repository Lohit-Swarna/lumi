import * as Accordion from "@radix-ui/react-accordion";
import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { ISSUES_URL, LIMITATIONS_URL } from "../config";

const ext = { target: "_blank", rel: "noopener noreferrer", className: "text-fg underline underline-offset-4" } as const;

const FAQS: { q: string; a: ReactNode }[] = [
  {
    q: "Is it really free?",
    a: "Yes. The code is Apache-2.0 and there is no paid tier, no account and no usage limit. The default models are under permissive licenses too. Your only costs are the computer it runs on and its electricity.",
  },
  {
    q: "Does audio leave my machine?",
    a: "No. Audio is transcribed by Whisper on your server and the language model runs in Ollama on the same machine. The only thing that goes out is a web search query, through your own SearXNG instance, when a question needs current information. You can turn web search off.",
  },
  {
    q: "Which models does it use?",
    a: "Qwen3 4B through Ollama by default (Apache-2.0), Whisper \u201csmall\u201d through faster-whisper for transcription, Silero for voice activity detection and a Piper voice for speech. You can pick any Ollama model, such as qwen3:1.7b for small machines or qwen3:14b on a GPU, and any Whisper size up to large-v3.",
  },
  {
    q: "Can it join a meeting without being admitted?",
    a: "No. In participant mode Nova asks to join like any guest and waits in the lobby until a host admits it. It never bypasses waiting rooms, admission or meeting restrictions. With the Chrome extension there is no separate participant at all: it works inside the call you already joined.",
  },
  {
    q: "Does it work with Microsoft Teams?",
    a: (
      <>
        Experimentally. The organizer's tenant has to allow anonymous joins, guest chat may be disabled, and the Teams web
        client changes often, so expect rough edges. Google Meet is the primary target. See the{" "}
        <a href={LIMITATIONS_URL} {...ext}>
          platform limitations
        </a>
        .
      </>
    ),
  },
  {
    q: "Do I need a GPU?",
    a: "No. It runs on a CPU with 8 GB of RAM (16 GB recommended); answers then take a few seconds longer. An NVIDIA GPU makes transcription and answers much faster and lets you use larger models.",
  },
  {
    q: "Is it affiliated with Google, Microsoft or Botato?",
    a: (
      <>
        No. MeetMind AI is an independent open-source project. Questions and bug reports are welcome on{" "}
        <a href={ISSUES_URL} {...ext}>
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
