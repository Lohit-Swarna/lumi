import { lazy, Suspense } from "react";
import { Badge } from "../components/ui/Badge";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";

// The demo is the heaviest part of the page; load it as its own chunk.
const DemoApp = lazy(() => import("../demo/DemoApp"));

function Placeholder() {
  return (
    <div className="card flex h-[900px] items-center justify-center text-[13px] text-muted lg:h-[640px]" aria-busy="true">
      Loading the demo
    </div>
  );
}

export function Demo() {
  return (
    <Section id="demo" className="border-t border-line">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <SectionHeader id="demo" eyebrow="Interactive demo" title="Watch one question go through the whole pipeline.">
          A scripted call with three people and Nova. Pick a question, press Play, and follow each agent as it works.
          Switch the transcript to Spanish or Hindi, or connect your own server for real answers.
        </SectionHeader>
        <Reveal className="shrink-0">
          <Badge tone="neutral" className="py-1 text-[12px]">
            <span className="h-1.5 w-1.5 rounded-full bg-faint" aria-hidden />
            Simulated demo, no audio leaves your browser
          </Badge>
        </Reveal>
      </div>
      <Reveal className="mt-12">
        <Suspense fallback={<Placeholder />}>
          <DemoApp />
        </Suspense>
      </Reveal>
    </Section>
  );
}
