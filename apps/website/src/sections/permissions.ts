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
    preview: "Lumi joins as soon as the meeting starts and shows a notice you can dismiss or use to send it away.",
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
    preview: "Lumi joins without asking and never speaks. It listens, takes notes and answers only on your screen.",
  },
  {
    id: "never",
    title: "Never join",
    short: "Lumi stays asleep until you wake it up.",
    preview: "Lumi is paused and won't join any meeting until you turn it back on.",
  },
];
