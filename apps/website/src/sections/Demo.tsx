import { lazy, Suspense } from "react";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";

// The demo is the heaviest part of the page; load it as its own chunk.
const DemoApp = lazy(() => import("../demo/DemoApp"));

function Placeholder() {
  return (
    <div className="flex h-[980px] items-center justify-center text-[13px] text-muted lg:h-[700px]" aria-busy="true">
      Loading the demo
    </div>
  );
}

export function Demo() {
  return (
    <Section id="demo">
      <SectionHeader id="demo" eyebrow="Try it" title={<>Sit in on a <em>pretend meeting.</em></>}>
        A short scripted call, right here in your browser. Pick a question for Lumi and press Play. Nothing you do here is
        recorded.
      </SectionHeader>
      <Reveal className="relative border-t border-line p-3 sm:p-8">
        <Suspense fallback={<Placeholder />}>
          <DemoApp />
        </Suspense>
      </Reveal>
    </Section>
  );
}
