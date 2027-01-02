/** Phone reading settings (engine: services/api/app/api/phone.py; docs/architecture/phone.md). */
import { request } from "./api";

export interface PairedPhone {
  id: string;
  name: string;
  paired_at: string;
  last_seen: string | null;
}

export interface PhoneStatus {
  /** False on a team server: phones open the server's own address there. */
  available: boolean;
  reason: string;
  enabled: boolean;
  running: boolean;
  port: number;
  /** Addresses a phone on the same network can open; empty when the computer isn't on a network. */
  urls: string[];
  error: string;
  /** False in a build without the phone page (developer setups). */
  page_ready: boolean;
  devices: PairedPhone[];
}

export interface PhonePairingCode {
  url: string;
  urls: string[];
  expires_in: number;
  /** QR modules, one string of "1" (dark) and "0" (light) per row. */
  qr: string[];
}

const enc = encodeURIComponent;

export const phoneAccessApi = {
  status: () => request<PhoneStatus>("GET", "/api/phone"),
  setEnabled: (enabled: boolean) => request<PhoneStatus>("PUT", "/api/phone", { body: { enabled } }),
  pair: () => request<PhonePairingCode>("POST", "/api/phone/pairings"),
  remove: (id: string) => request<PhoneStatus>("DELETE", `/api/phone/devices/${enc(id)}`),
  removeAll: () => request<PhoneStatus>("DELETE", "/api/phone/devices"),
};

/** The QR rows as one SVG path (one unit per module, with a 4-module quiet zone). */
export function qrPath(rows: string[]): { d: string; size: number } {
  const quiet = 4;
  let d = "";
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (row[x] === "1") {
        let w = 1;
        while (row[x + w] === "1") w++;
        d += `M${x + quiet} ${y + quiet}h${w}v1h-${w}z`;
        x += w;
      } else x++;
    }
  });
  return { d, size: (rows[0]?.length ?? 0) + quiet * 2 };
}
