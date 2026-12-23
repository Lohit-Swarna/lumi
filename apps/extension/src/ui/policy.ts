import type { ResponsePolicy } from "../shared/types";

export const POLICY_OPTIONS: { value: ResponsePolicy; label: string; hint: string }[] = [
  { value: "auto", label: "Auto", hint: "Answers are posted to the meeting automatically (chat, and voice if enabled)." },
  { value: "suggest", label: "Suggest", hint: "Answers wait in the side panel until you approve posting them." },
  { value: "silent", label: "Never interrupt", hint: "Only transcribes and answers what you ask in the side panel. Nothing is posted." },
];
