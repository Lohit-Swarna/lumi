import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { THIRD_PARTY_URL } from "../config";

const STACK: { name: string; role: string; license: string; note?: string }[] = [
  { name: "Ollama", role: "Runs the language model locally", license: "MIT" },
  { name: "Qwen3", role: "Default language model (qwen3:4b; larger sizes on a GPU)", license: "Apache-2.0" },
  { name: "faster-whisper", role: "Speech recognition engine", license: "MIT" },
  { name: "Whisper weights", role: "Speech recognition model, 99 languages", license: "MIT" },
  { name: "Silero VAD", role: "Voice activity detection", license: "MIT" },
  { name: "Piper", role: "Text to speech", license: "MIT", note: "espeak-ng (GPL-3.0) runs as a separate program" },
  { name: "SearXNG", role: "Private metasearch for web research", license: "AGPL-3.0", note: "Runs as a separate, unmodified service" },
  { name: "FastAPI", role: "API and WebSocket server", license: "MIT" },
  { name: "PostgreSQL", role: "Meetings, transcripts and settings", license: "PostgreSQL" },
  { name: "pgvector", role: "Semantic meeting memory", license: "PostgreSQL" },
  { name: "Redis-compatible cache", role: "Search cache and job queue", license: "Valkey: BSD-3", note: "Any Redis-compatible server works" },
  { name: "Playwright", role: "Browser automation for the AI participant", license: "Apache-2.0" },
  { name: "Tauri", role: "Desktop app shell", license: "MIT / Apache-2.0" },
];

export function Stack() {
  return (
    <Section id="stack" className="border-t border-line">
      <div className="grid gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
        <SectionHeader id="stack" eyebrow="Technology" title="Open components, each doing one job.">
          Every part is replaceable through configuration. Swap the model for a bigger one, point at an existing SearXNG,
          or change the voice.
          <a
            href={THIRD_PARTY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 block text-[14px] text-muted underline underline-offset-4 hover:text-fg"
          >
            Full third-party license notes
          </a>
        </SectionHeader>
        <Reveal>
          <div className="overflow-hidden rounded-lg border border-line">
            <table className="w-full text-left text-[14px]">
              <caption className="sr-only">Components, their role and license</caption>
              <thead className="bg-surface-1 text-[12px] text-faint">
                <tr>
                  <th scope="col" className="px-5 py-3 font-medium">Component</th>
                  <th scope="col" className="hidden px-5 py-3 font-medium sm:table-cell">Role</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">License</th>
                </tr>
              </thead>
              <tbody>
                {STACK.map((s) => (
                  <tr key={s.name} className="border-t border-line transition-colors duration-150 hover:bg-surface-1">
                    <th scope="row" className="px-5 py-3.5 align-top font-medium text-fg">
                      {s.name}
                      <div className="mt-0.5 text-[12.5px] font-normal text-muted sm:hidden">{s.role}</div>
                      {s.note && <div className="mt-0.5 text-[12px] font-normal text-faint sm:hidden">{s.note}</div>}
                    </th>
                    <td className="hidden px-5 py-3.5 align-top text-muted sm:table-cell">
                      {s.role}
                      {s.note && <div className="mt-0.5 text-[12.5px] text-faint">{s.note}</div>}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right align-top font-mono text-[12px] text-muted">{s.license}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Reveal>
      </div>
    </Section>
  );
}
