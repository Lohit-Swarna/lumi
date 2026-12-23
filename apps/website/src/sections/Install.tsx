import * as Tabs from "@radix-ui/react-tabs";
import { Cpu, HardDrive, MemoryStick, MonitorCog } from "lucide-react";
import { CodeBlock, type CodeLine } from "../components/ui/CodeBlock";
import { Reveal } from "../components/ui/Reveal";
import { Section, SectionHeader } from "../components/ui/Section";
import { GITHUB_URL, LOCAL_API_URL } from "../config";
import { cn } from "../lib/cn";

const repoDir = GITHUB_URL.split("/").pop() ?? "meetmind-ai";

const DOCKER: CodeLine[] = [
  { text: `git clone ${GITHUB_URL} && cd ${repoDir} && cp .env.example .env && docker compose up -d` },
  { text: "# first start downloads the language model (~2.5 GB), a Piper voice and Whisper", kind: "comment" },
  { text: `# then open ${LOCAL_API_URL}`, kind: "comment" },
];

const DOCKER_GPU: CodeLine[] = [
  { text: "docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d" },
  { text: "# NVIDIA GPU: Whisper large-v3 on CUDA, faster answers", kind: "comment" },
];

const LOCAL: CodeLine[] = [
  { text: `git clone ${GITHUB_URL} && cd ${repoDir}` },
  { text: "# Ollama and SearXNG in containers, the API and dashboard from source", kind: "comment" },
  { text: "docker compose up -d ollama searxng" },
  { text: "cd services/api && python3 -m venv .venv && .venv/bin/pip install -e \".[stt,dev]\"" },
  { text: "MA_LLM_BACKEND=fake MA_STT_BACKEND=fake MA_TTS_BACKEND=fake .venv/bin/uvicorn app.main:app --reload --port 8000" },
  { text: "# demo mode above needs no models; drop the three MA_* variables to use the real ones", kind: "comment" },
  { text: "cd ../../apps/dashboard && npm install && npm run dev" },
];

const EXTENSION: CodeLine[] = [
  { text: "cd apps/extension && npm install && npm run build" },
  { text: "# Chrome: open chrome://extensions, turn on Developer mode,", kind: "comment" },
  { text: "# click \"Load unpacked\" and choose apps/extension/dist", kind: "comment" },
];

const HW = [
  { icon: MemoryStick, k: "Memory", v: "8 GB minimum", d: "16 GB recommended for larger models" },
  { icon: Cpu, k: "Processor", v: "4+ CPU cores", d: "Runs on CPU only; slower, but works" },
  { icon: MonitorCog, k: "GPU", v: "Optional", d: "An NVIDIA GPU makes answers and transcription much faster" },
  { icon: HardDrive, k: "Disk", v: "About 10 GB", d: "For models, plus your meeting data" },
];

const tabCls =
  "h-8 whitespace-nowrap rounded-sm px-3 text-[13px] transition-colors duration-150 data-[state=active]:bg-surface-1 data-[state=active]:text-fg data-[state=active]:shadow-[var(--mm-shadow)] data-[state=active]:ring-1 data-[state=active]:ring-line-strong data-[state=inactive]:text-muted hover:text-fg";

function Steps({ items }: { items: string[] }) {
  return (
    <ol className="mt-6 grid gap-3 sm:grid-cols-3">
      {items.map((s, i) => (
        <li key={s} className="flex gap-3 text-[13.5px] leading-relaxed text-muted">
          <span className="font-mono text-[11px] leading-6 text-faint">{String(i + 1).padStart(2, "0")}</span>
          <span>{s}</span>
        </li>
      ))}
    </ol>
  );
}

export function Install() {
  return (
    <Section id="install" className="border-t border-line">
      <SectionHeader id="install" eyebrow="Install" title="Running in one command.">
        Docker Compose starts the API, dashboard, Ollama and SearXNG together. Or run the pieces yourself while you
        develop.
      </SectionHeader>
      <Reveal className="mt-12">
        <Tabs.Root defaultValue="docker">
          <Tabs.List
            aria-label="Installation method"
            className="scrollbar-thin inline-flex max-w-full overflow-x-auto rounded-md border border-line bg-surface-2 p-0.5"
          >
            <Tabs.Trigger value="docker" className={tabCls}>Docker Compose</Tabs.Trigger>
            <Tabs.Trigger value="local" className={tabCls}>Local development</Tabs.Trigger>
            <Tabs.Trigger value="extension" className={tabCls}>Chrome extension</Tabs.Trigger>
            <Tabs.Trigger value="hardware" className={tabCls}>Hardware</Tabs.Trigger>
          </Tabs.List>

          <div className="mt-6">
            <Tabs.Content value="docker" className="outline-none">
              <CodeBlock title="Terminal" lines={DOCKER} />
              <CodeBlock title="With an NVIDIA GPU" lines={DOCKER_GPU} className="mt-3" />
              <Steps
                items={[
                  "Open the dashboard and wait until every component on the System page is green.",
                  "Try the built-in test room: a Meet-style call that runs the whole pipeline without a real meeting.",
                  "Paste a Google Meet link, or install the Chrome extension and use your own tab.",
                ]}
              />
            </Tabs.Content>
            <Tabs.Content value="local" className="outline-none">
              <CodeBlock title="Terminal" lines={LOCAL} />
              <p className="mt-5 max-w-2xl text-[13.5px] leading-relaxed text-muted">
                Demo mode replaces the language model, speech recognition and voice with stand-ins, so you can work on the
                interface and the meeting drivers without downloading anything. The dashboard dev server proxies to the API on
                port 8000.
              </p>
            </Tabs.Content>
            <Tabs.Content value="extension" className="outline-none">
              <CodeBlock title="Build and load the extension" lines={EXTENSION} />
              <p className="mt-5 max-w-2xl text-[13.5px] leading-relaxed text-muted">
                In the extension's options, set your server address ({LOCAL_API_URL} by default) and API token if you use one.
                Then open a Meet call, start a session from the extension, and answers appear in its side panel. By default
                they are suggestions you approve before anything is posted.
              </p>
            </Tabs.Content>
            <Tabs.Content value="hardware" className="outline-none">
              <ul className="grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
                {HW.map((h) => {
                  const Icon = h.icon;
                  return (
                    <li key={h.k} className="bg-surface-1 p-6">
                      <Icon size={18} strokeWidth={1.75} className="text-violet" aria-hidden />
                      <div className="mt-4 text-[12px] text-faint">{h.k}</div>
                      <div className="mt-1 text-[18px] font-semibold tracking-[-0.02em] text-fg">{h.v}</div>
                      <div className={cn("mt-1.5 text-[13px] leading-relaxed text-muted")}>{h.d}</div>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-5 max-w-2xl text-[13.5px] leading-relaxed text-muted">
                Linux, macOS and Windows (via Docker Desktop or WSL 2). Use qwen3:1.7b on small machines, or qwen3:8b and
                larger with a GPU.
              </p>
            </Tabs.Content>
          </div>
        </Tabs.Root>
      </Reveal>
    </Section>
  );
}
