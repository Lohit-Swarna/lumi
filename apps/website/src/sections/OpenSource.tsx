import { Reveal } from "../components/ui/Reveal";

const NAMES = ["Ollama", "faster-whisper", "Piper", "SearXNG", "Playwright", "FastAPI", "PostgreSQL"];

export function OpenSource() {
  return (
    <section aria-labelledby="oss-title" className="border-y border-line bg-surface-1/40 py-10">
      <div className="page">
        <Reveal className="flex flex-col items-center gap-6 lg:flex-row lg:gap-12">
          <h2 id="oss-title" className="eyebrow shrink-0 text-center lg:text-left">
            Built on open source
          </h2>
          <ul className="flex flex-wrap items-center justify-center gap-x-9 gap-y-4 lg:flex-1 lg:justify-between">
            {NAMES.map((n) => (
              <li key={n}>
                <a
                  href="#stack"
                  className="text-[17px] font-semibold tracking-[-0.03em] text-muted transition-colors duration-150 hover:text-fg"
                >
                  {n}
                </a>
              </li>
            ))}
          </ul>
        </Reveal>
      </div>
    </section>
  );
}
