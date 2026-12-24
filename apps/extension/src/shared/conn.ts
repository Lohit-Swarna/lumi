// Which Lumi the extension talks to: the team address from "For IT teams" when one is set, otherwise the
// Lumi app on this computer found through pairing. Pure, unit tested.

import type { Conn } from "./backend";
import type { PairState } from "./pairing";
import type { Settings } from "./settings";

export interface ResolvedConn extends Conn {
  /** true: a team address from "For IT teams"; false: Lumi on this computer (paired). */
  team: boolean;
}

export function resolveConn(s: Pick<Settings, "backendUrl" | "apiToken">, p: PairState): ResolvedConn | null {
  if (s.backendUrl) return { backendUrl: s.backendUrl, apiToken: s.apiToken, team: true };
  if (p.status === "paired" && p.engineUrl && p.token) return { backendUrl: p.engineUrl, apiToken: p.token, team: false };
  return null;
}
