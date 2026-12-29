import { Check, Globe } from "lucide-react";
import type { ReactNode } from "react";
import { Mascot, type MascotState } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";

/* One meeting with Lumi in it, told as four cells across the grid. */

function Step({ n, time, title, caption, state, tint, children }: {
  n: number;
  time: string;
  title: string;
  caption: string;
  state: MascotState;
  tint: string;
  children: ReactNode;
}) {
  return (
    <Reveal as="li" delay={n * 0.06} className="flex flex-col border-b border-line sm:[&:nth-child(odd)]:border-r lg:border-b-0 lg:border-r lg:last:border-r-0">
      <div className="relative flex h-[250px] flex-col justify-between overflow-hidden p-5" style={{ background: `radial-gradient(120% 90% at 20% 100%, ${tint}, transparent 70%)` }}>
        <span className="text-[13px] tabular-nums text-muted">{time}</span>
        <div className="flex items-end gap-3">
          <Mascot size={50} state={state} className="lumi-small lumi-glow shrink-0" />
          <div className="min-w-0 flex-1">{children}</div>
        </div>
      </div>
      <div className="border-t border-line p-5 pb-8">
        <h3 className="serif text-[30px] leading-tight">{title}</h3>
        <p className="mt-2 text-[15.5px] leading-relaxed text-muted">{caption}</p>
      </div>
    </Reveal>
  );
}

function Card({ children, dark = false }: { children: ReactNode; dark?: boolean }) {
  return (
    <div className={"rounded-xl px-3 py-2.5 text-[13.5px] leading-snug shadow-[0_12px_30px_-20px_rgba(17,16,20,0.5)] " + (dark ? "bg-ink text-paper" : "glass")}>
      {children}
    </div>
  );
}

export function HowItWorks() {
  return (
    <Section id="how">
      <SectionHeader id="how" eyebrow="How it works" title={<>Here's a meeting with <em>Lumi in it.</em></>}>
        Install it like any app on Windows or Mac and sign in with Google or GitHub. Then Lumi waits at the edge of your screen
        until your next call.
      </SectionHeader>
      <ol className="grid border-t border-line sm:grid-cols-2 lg:grid-cols-4">
        <Step n={0} time="10:00" title="It asks first." caption="Say yes and it joins as a participant called Lumi. Say no, or ignore it, and it stays out." state="asking" tint="rgba(139,109,255,0.32)">
          <Card>
            <b className="font-semibold">Hey, can I join in?</b>
            <span className="mt-2 flex gap-1.5 text-[12px]">
              <span className="rounded-full bg-ink px-2.5 py-0.5 text-paper">Join</span>
              <span className="rounded-full border border-white/15 px-2 py-0.5">Not now</span>
            </span>
          </Card>
        </Step>
        <Step n={1} time="10:12" title="It writes it all down." caption="Decisions and action items, with who and when, appear while people talk." state="listening" tint="rgba(255,197,107,0.22)">
          <Card>
            <span className="block text-[11.5px] uppercase tracking-wide text-muted">Decided</span>
            <span className="mt-0.5 block">Launch moves to the 14th</span>
            <span className="mt-1 flex items-center gap-1.5">
              <Check size={12} strokeWidth={2.5} /> <span><b className="font-semibold">Dev</b> fixes sign-up · Tue</span>
            </span>
          </Card>
        </Step>
        <Step n={2} time="10:31" title="It answers when asked." caption="Say “Hey Lumi” and ask. The answer lands in the call's chat, with where it came from." state="speaking" tint="rgba(143,227,184,0.2)">
          <div className="space-y-1.5">
            <div className="flex justify-end">
              <Card dark>Hey Lumi, how many fit in the hall?</Card>
            </div>
            <Card>
              120 people.
              <span className="mt-0.5 flex items-center gap-1 text-[11.5px] text-muted">
                <Globe size={11} strokeWidth={2} /> venue website
              </span>
            </Card>
          </div>
        </Step>
        <Step n={3} time="10:58" title="It wraps up." caption="Before anyone leaves, the recap is in the chat. The full notes wait on your computer." state="idle" tint="rgba(255,140,120,0.2)">
          <Card>
            <b className="font-semibold">Recap</b>
            <span className="mt-1 block text-muted">3 decisions · 4 action items · all with owners</span>
          </Card>
        </Step>
      </ol>
    </Section>
  );
}
