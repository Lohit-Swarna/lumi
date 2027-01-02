/**
 * Website accounts are switched on by one public file, site-config.json, next to index.html. It holds the
 * accounts project's address and its public browser key, which is safe to publish (row-level security in
 * supabase/accounts.sql keeps every row to its owner). With the file empty or missing, the site shows no
 * Sign in button and works exactly as before. See docs/website-accounts.md.
 */
export interface AccountConfig {
  url: string;
  anonKey: string;
}

/** Only a project address on the accounts host is accepted, so a typo can't send sign-ins elsewhere. */
export function readAccountConfig(raw: unknown): AccountConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const url = typeof r.supabaseUrl === "string" ? r.supabaseUrl.trim().replace(/\/+$/, "") : "";
  const anonKey = typeof r.supabaseAnonKey === "string" ? r.supabaseAnonKey.trim() : "";
  if (!/^https:\/\/[a-z0-9]{10,40}\.supabase\.co$/.test(url)) return null;
  if (anonKey.length < 20 || /\s/.test(anonKey)) return null;
  return { url, anonKey };
}

export async function loadAccountConfig(): Promise<AccountConfig | null> {
  try {
    const root = (typeof document !== "undefined" && document.body?.dataset.root) || "./";
    const res = await fetch(`${root}site-config.json`, { cache: "no-cache" });
    if (!res.ok) return null;
    return readAccountConfig(await res.json());
  } catch {
    return null;
  }
}
