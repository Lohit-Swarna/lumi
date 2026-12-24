// Words people never see in the extension (contract v4, "Extension UI words"). The UI tests and the
// end-to-end test scan every rendered page for them, and texts that come from Lumi itself (error details)
// are passed through `friendlyText` so a technical message never reaches the screen.

export const TECH_WORDS = [
  "backend",
  "back-end",
  "server",
  "servers",
  "localhost",
  "127.0.0.1",
  "token",
  "tokens",
  "api",
  "url",
  "urls",
  "websocket",
  "web socket",
  "port",
  "http",
  "https",
  "endpoint",
  "json",
] as const;

function escape(word: string) {
  return word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole words only: "support", "report" and "rapid" are fine. */
export const TECH_WORDS_RE = new RegExp(`(?<![a-z0-9])(${TECH_WORDS.map(escape).join("|")})(?![a-z0-9])`, "gi");

export function techWordsIn(text: string): string[] {
  return [...text.matchAll(TECH_WORDS_RE)].map((m) => m[0]);
}

/** `text` when it reads fine for people, otherwise `fallback`. */
export function friendlyText(text: string | undefined | null, fallback: string): string {
  const t = (text ?? "").trim();
  if (!t || techWordsIn(t).length) return fallback;
  return t;
}
