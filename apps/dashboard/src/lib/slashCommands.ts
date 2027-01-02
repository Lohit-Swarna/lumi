// Slash commands for the Ask boxes. The same names work in the meeting chat (services/api/app/agent/commands.py).
// Pure and unit-tested; the pop-up list is components/SlashMenu.tsx.

/** Where a command can be typed: a meeting's Ask box, or "Ask your meetings" (all past meetings). */
export type SlashScope = "meeting" | "memory";

export interface SlashCommand {
  name: string;
  /** What follows the name, e.g. "<language> [text]". */
  usage: string;
  description: string;
  aliases: string[];
  scopes: SlashScope[];
  /** Only while the meeting is live. */
  liveOnly?: boolean;
  /** Needs text after the name before it can run. */
  needsArg?: boolean;
  /** Shown as a hint in the list. */
  example?: string;
}

export const SLASH_COMMANDS: SlashCommand[] = [
  { name: "summary", usage: "", description: "The notes so far", aliases: ["sum", "notes"], scopes: ["meeting"] },
  { name: "actions", usage: "", description: "Open action items: who does what, by when", aliases: ["todo", "todos", "tasks", "action"], scopes: ["meeting"] },
  { name: "recap", usage: "", description: "Write the follow-up email in your own mail. Lumi never sends it", aliases: ["followup", "follow-up", "email"], scopes: ["meeting"] },
  { name: "translate", usage: "<language> [text]", description: "Translate the last few minutes, or your text", aliases: ["tr"], scopes: ["meeting"], needsArg: true, example: "/translate hi" },
  { name: "search", usage: "<words>", description: "Find where something was said, in this and past meetings", aliases: ["s", "find"], scopes: ["meeting", "memory"], needsArg: true, example: "/search budget" },
  { name: "web", usage: "<question>", description: "Search the web for an answer", aliases: ["google", "websearch"], scopes: ["meeting"], needsArg: true },
  { name: "ask", usage: "<question>", description: "Ask a question", aliases: ["q"], scopes: ["meeting"], needsArg: true },
  { name: "doc", usage: "<what to write>", description: "Start a shared doc", aliases: ["document"], scopes: ["meeting"], liveOnly: true, needsArg: true },
  { name: "board", usage: "<what to put on it>", description: "Start a whiteboard", aliases: ["whiteboard", "wb"], scopes: ["meeting"], liveOnly: true, needsArg: true },
  { name: "screen", usage: "", description: "Describe what's on the shared screen", aliases: ["screenshot"], scopes: ["meeting"], liveOnly: true },
  { name: "stop", usage: "", description: "Stop listening and leave the call", aliases: ["stoplistening", "quit"], scopes: ["meeting"], liveOnly: true },
  { name: "help", usage: "", description: "List the commands", aliases: ["commands", "?"], scopes: ["meeting", "memory"] },
];

export function commandsFor(scope: SlashScope, live = true): SlashCommand[] {
  return SLASH_COMMANDS.filter((c) => c.scopes.includes(scope) && (live || !c.liveOnly));
}

export function findCommand(name: string, list: SlashCommand[] = SLASH_COMMANDS): SlashCommand | undefined {
  const n = name.toLowerCase();
  return list.find((c) => c.name === n || c.aliases.includes(n));
}

/** "/tr hi hello" -> { command: translate, arg: "hi hello" }; null when it isn't a known command. */
export function parseSlash(text: string, list: SlashCommand[] = SLASH_COMMANDS): { command: SlashCommand; arg: string } | null {
  const m = /^\/([\w?-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  const command = findCommand(m[1], list);
  return command ? { command, arg: (m[2] ?? "").trim() } : null;
}

/**
 * The commands to offer while typing: only while the text is "/" plus a partial name (no space yet).
 * Names that start with what was typed come first, then aliases, then names that contain it.
 */
export function matchCommands(text: string, list: SlashCommand[]): SlashCommand[] {
  const m = /^\/([\w?-]*)$/.exec(text);
  if (!m) return [];
  const q = m[1].toLowerCase();
  if (!q) return list;
  const rank = (c: SlashCommand) =>
    c.name.startsWith(q) ? 0 : c.aliases.some((a) => a.startsWith(q)) ? 1 : c.name.includes(q) || (q.length >= 3 && c.description.toLowerCase().includes(q)) ? 2 : 3;
  return list.filter((c) => rank(c) < 3).sort((a, b) => rank(a) - rank(b));
}

/** What the box holds after picking a command: "/translate " when it takes text, "/summary" when not. */
export function completion(c: SlashCommand): string {
  return c.usage ? `/${c.name} ` : `/${c.name}`;
}

export function usageLine(c: SlashCommand): string {
  return `/${c.name}${c.usage ? ` ${c.usage}` : ""}`;
}
