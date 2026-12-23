import { AudioLines, BookOpenText, Brain, Ear, GitFork, Globe, Languages, MessageSquareText, NotebookPen, ScanSearch, Volume2, type LucideIcon } from "lucide-react";

export interface AgentMeta { label: string; icon: LucideIcon; color: string; description: string }

/** Display metadata for each agent named in the contract. Colours are muted and work in both themes. */
export const AGENT_META: Record<string, AgentMeta> = {
  coordinator: { label: "Coordinator", icon: GitFork, color: "var(--mm-violet)", description: "Routes work between agents and applies the response policy" },
  listening: { label: "Listening", icon: Ear, color: "#8b93a7", description: "Voice activity detection on the meeting audio" },
  transcription: { label: "Transcription", icon: AudioLines, color: "var(--mm-blue)", description: "Speech to text with Whisper" },
  context: { label: "Context", icon: BookOpenText, color: "#5fb3b3", description: "Pulls recent transcript and memory for a question" },
  intent: { label: "Intent", icon: ScanSearch, color: "#c792ea", description: "Detects questions addressed to the assistant" },
  research: { label: "Research", icon: Globe, color: "var(--mm-amber)", description: "Searches the web and reads pages" },
  answer: { label: "Answer", icon: MessageSquareText, color: "var(--mm-violet)", description: "Writes the cited answer" },
  translation: { label: "Translation", icon: Languages, color: "#7fc8a9", description: "Translates transcript lines" },
  voice: { label: "Voice", icon: Volume2, color: "#f78c6c", description: "Speaks answers into the call" },
  memory: { label: "Memory", icon: Brain, color: "#82aaff", description: "Stores and retrieves semantic memory" },
  summary: { label: "Summary", icon: NotebookPen, color: "var(--mm-green)", description: "Running notes and final minutes" },
};

export function agentMeta(name: string): AgentMeta {
  return AGENT_META[name] ?? { label: name, icon: GitFork, color: "var(--mm-text-muted)", description: "" };
}
