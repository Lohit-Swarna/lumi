import { ArrowRight, Laptop, Monitor } from "lucide-react";
import { HeroCTA } from "../components/HeroCTA";
import { LitText } from "../components/LitText";
import { Mascot } from "../components/Mascot";
import { Reveal } from "../components/ui/Reveal";
import { link } from "../lib/page";

export function PrivacyTeaser() {
  return (
    <section id="privacy" aria-labelledby="privacy-title" className="relative overflow-hidden px-5 py-24 sm:py-32">
      <div aria-hidden className="spotlight pointer-events-none absolute left-1/2 top-1/2 h-[900px] w-[1200px] -translate-x-1/2 -translate-y-1/2 opacity-70" />
      <div className="relative mx-auto max-w-[1000px] text-center">
        <p className="text-[13px] uppercase tracking-[0.16em] text-muted">Privacy</p>
        <LitText
          as="h2"
          id="privacy-title"
          text="What's said in your meetings *stays *on *your *computer. No cloud copy. No recordings kept. Open source, so anyone can check."
          className="mt-8 text-[clamp(2.2rem,1rem+3.6vw,4.4rem)] leading-[1.06] tracking-[-0.04em] text-ink"
        />
        <a href={link("privacy")} className="mt-12 inline-flex items-center gap-2 text-[15px] text-ink/85 hover:text-lilac">
          How Lumi keeps it private <ArrowRight size={15} />
        </a>
      </div>
    </section>
  );
}

export function GetTeaser() {
  const cards = [
    { name: "Windows", detail: "Windows 10 and 11", icon: Monitor },
    { name: "Mac", detail: "macOS 13 or later", icon: Laptop },
  ];
  return (
    <section aria-labelledby="get-title" className="px-5 pb-28 sm:pb-36">
      <div className="mx-auto max-w-[1120px]">
        <div className="max-w-[720px]">
          <p className="text-[13px] uppercase tracking-[0.16em] text-muted">Get Lumi</p>
          <h2 id="get-title" className="mt-5 text-title text-ink">
            Made for your desk, <em>not the cloud.</em>
          </h2>
        </div>
        <div className="mt-14 grid gap-4 md:grid-cols-2">
          {cards.map((c, i) => (
            <Reveal key={c.name} delay={i * 0.06}>
              <a href={link("download")} className="frame-light group block">
                <div className="flex h-[260px] flex-col justify-between overflow-hidden rounded-[21px] bg-[var(--card-bg)] p-7 transition-colors group-hover:bg-[var(--card-hover)] sm:p-9">
                  <c.icon size={26} strokeWidth={1.25} className="text-ink/80" />
                  <div className="flex items-end justify-between gap-4">
                    <div>
                      <p className="text-[clamp(2.4rem,1.6rem+2vw,3.6rem)] font-medium leading-none tracking-[-0.05em]">{c.name}</p>
                      <p className="mt-3 text-[15px] text-muted">{c.detail}</p>
                    </div>
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-fx/[0.06] transition-colors group-hover:bg-ink group-hover:text-paper">
                      <ArrowRight size={18} />
                    </span>
                  </div>
                </div>
              </a>
            </Reveal>
          ))}
        </div>
        <p className="mt-6 text-[14.5px] text-muted">
          Also on Linux. Free and open source, with no account needed beyond the Google or GitHub one you already have.
        </p>
      </div>
    </section>
  );
}

export function Closing() {
  return (
    <section id="cta" aria-labelledby="cta-title" className="relative overflow-hidden px-5 py-24 sm:py-32">
      <div aria-hidden className="spotlight breathe pointer-events-none absolute left-1/2 top-[-60px] h-[900px] w-[1300px] -translate-x-1/2" />
      <Reveal className="relative mx-auto flex max-w-[900px] flex-col items-center text-center">
        <div className="lumi-glow">
          <Mascot size={110} state="asking" label="Lumi" />
        </div>
        <h2 id="cta-title" className="mt-12 text-display text-ink">
          <span className="ink-fade">Bring Lumi</span> <em>to your next call.</em>
        </h2>
        <p className="mt-6 max-w-[480px] text-[18px] leading-relaxed text-muted">It asks first, it remembers everything that matters, and it's free.</p>
        <div className="mt-10">
          <HeroCTA center />
        </div>
      </Reveal>
    </section>
  );
}
