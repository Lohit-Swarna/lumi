/**
 * The join permission levels shown on the site. The ids match the app's `companion.join_policy`
 * setting (docs/architecture/interfaces.md, "v2: Lumi desktop companion").
 */
export type JoinPolicy = "ask" | "auto" | "calendar" | "quiet" | "never";

export interface Level {
  id: JoinPolicy;
  title: string;
  short: string;
  /** what Lumi does, in one sentence, announced when the level is selected */
  preview: string;
  tag?: string;
}

/**
 * How Lumi joins once it may (the app's `companion.join_mode`, default "auto"): as its own participant named
 * Lumi on Google Meet, Microsoft Teams and Zoom, otherwise by listening on this computer.
 */
export const JOIN_WAYS: { app: string; how: string }[] = [
  { app: "Google Meet", how: "Joins as a participant" },
  { app: "Microsoft Teams", how: "Joins as a participant" },
  { app: "Zoom", how: "Joins as a participant" },
  { app: "Other apps", how: "Listens on your computer" },
];

export const LEVELS: Level[] = [
  {
    id: "ask",
    title: "Always ask",
    short: "Lumi asks before every meeting. Ignore it and it stays out.",
    preview: "Lumi asks every time a meeting starts, and only joins when you say yes.",
    tag: "Default",
  },
  {
    id: "auto",
    title: "Join without asking",
    short: "Lumi joins on its own and tells you, with a one-click Leave.",
    preview: "Lumi joins as soon as the meeting starts, says hello in the chat and shows you a notice you can dismiss or use to send it away.",
  },
  {
    id: "calendar",
    title: "Join meetings on my calendar, ask for the rest",
    short: "Planned meetings: straight in. Surprise calls: it asks.",
    preview: "Meetings on your calendar get Lumi automatically. Anything unplanned gets a question first.",
  },
  {
    id: "quiet",
    title: "Join quietly",
    short: "Lumi joins without asking, but only listens and takes notes.",
    preview: "Lumi joins without asking and never posts or speaks. It listens, takes notes and answers only on your screen.",
  },
  {
    id: "never",
    title: "Never join",
    short: "Lumi stays asleep until you wake it up.",
    preview: "Lumi is paused and won't join any meeting until you turn it back on.",
  },
];
