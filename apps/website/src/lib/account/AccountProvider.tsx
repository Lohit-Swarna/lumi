import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { loadAccountConfig } from "./config";

export type Provider = "google" | "github";

export interface Account {
  id: string;
  name: string;
  email: string;
  avatar: string | null;
  provider: Provider | string;
  notify: boolean;
  joined: string | null;
}

type Status = "off" | "loading" | "signed-out" | "signed-in";

interface AccountContext {
  status: Status;
  account: Account | null;
  error: string | null;
  signIn: (provider: Provider) => Promise<void>;
  signOut: () => Promise<void>;
  setNotify: (on: boolean) => Promise<void>;
  deleteAccount: () => Promise<void>;
  /** which dialog is open, so the header and the page can open the same ones */
  dialog: "sign-in" | "account" | null;
  openDialog: (d: "sign-in" | "account" | null) => void;
}

const Ctx = createContext<AccountContext | null>(null);
const RETURN_KEY = "lumi-open-account";

/** Only pictures from the two sign-in providers are shown (the page's security policy allows just these). */
export function safeAvatar(url: unknown): string | null {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return null;
    if (u.hostname === "avatars.githubusercontent.com" || u.hostname.endsWith(".googleusercontent.com")) return u.toString();
  } catch {
    /* not a URL */
  }
  return null;
}

function fromSession(s: Session, row?: { name?: string | null; notify_release?: boolean; created_at?: string } | null): Account {
  const u = s.user;
  const m = (u.user_metadata ?? {}) as Record<string, unknown>;
  const name = (row?.name || m.full_name || m.name || m.user_name || u.email || "You") as string;
  return {
    id: u.id,
    name: String(name),
    email: u.email ?? "",
    avatar: safeAvatar(m.avatar_url ?? m.picture),
    provider: (u.app_metadata?.provider as string) ?? "",
    notify: Boolean(row?.notify_release),
    joined: row?.created_at ?? u.created_at ?? null,
  };
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"sign-in" | "account" | null>(null);
  const client = useRef<SupabaseClient | null>(null);

  const loadProfile = useCallback(async (s: Session) => {
    const sb = client.current!;
    const m = (s.user.user_metadata ?? {}) as Record<string, unknown>;
    // make sure the row exists, then read it back (an existing notify choice is kept)
    await sb.from("profiles").upsert(
      {
        id: s.user.id,
        name: String(m.full_name || m.name || m.user_name || ""),
        avatar_url: safeAvatar(m.avatar_url ?? m.picture),
        provider: (s.user.app_metadata?.provider as string) ?? null,
      },
      { onConflict: "id", ignoreDuplicates: false },
    );
    const { data } = await sb.from("profiles").select("name, notify_release, created_at").eq("id", s.user.id).maybeSingle();
    setAccount(fromSession(s, data));
  }, []);

  useEffect(() => {
    let live = true;
    let unsub: (() => void) | undefined;
    (async () => {
      const cfg = await loadAccountConfig();
      if (!live) return;
      if (!cfg) {
        setStatus("off");
        return;
      }
      const { createClient } = await import("@supabase/supabase-js");
      const sb = createClient(cfg.url, cfg.anonKey, {
        auth: { flowType: "pkce", persistSession: true, detectSessionInUrl: true, storageKey: "lumi-site-auth" },
      });
      client.current = sb;
      const { data } = await sb.auth.getSession();
      if (!live) return;
      // drop ?code=... from the address bar after the sign-in comes back
      if (new URLSearchParams(location.search).has("code")) {
        history.replaceState(null, "", location.pathname + location.hash);
      }
      if (data.session) {
        setStatus("signed-in");
        setAccount(fromSession(data.session));
        loadProfile(data.session).catch(() => undefined);
        if (sessionStorage.getItem(RETURN_KEY)) {
          sessionStorage.removeItem(RETURN_KEY);
          setDialog("account");
        }
      } else {
        setStatus("signed-out");
      }
      const sub = sb.auth.onAuthStateChange((_e, s) => {
        if (s) {
          setStatus("signed-in");
          setAccount((a) => a ?? fromSession(s));
        } else {
          setStatus("signed-out");
          setAccount(null);
        }
      });
      unsub = () => sub.data.subscription.unsubscribe();
    })().catch(() => live && setStatus("off"));
    return () => {
      live = false;
      unsub?.();
    };
  }, [loadProfile]);

  const signIn = useCallback(async (provider: Provider) => {
    const sb = client.current;
    if (!sb) return;
    setError(null);
    sessionStorage.setItem(RETURN_KEY, "1");
    const { error } = await sb.auth.signInWithOAuth({
      provider,
      options: { redirectTo: location.origin + location.pathname },
    });
    if (error) setError("Sign-in didn't start. Please try again.");
  }, []);

  const signOut = useCallback(async () => {
    await client.current?.auth.signOut();
    setDialog(null);
  }, []);

  const setNotify = useCallback(
    async (on: boolean) => {
      const sb = client.current;
      if (!sb || !account) return;
      setAccount({ ...account, notify: on });
      const { error } = await sb.from("profiles").update({ notify_release: on, updated_at: new Date().toISOString() }).eq("id", account.id);
      if (error) {
        setAccount({ ...account });
        setError("That didn't save. Please try again.");
      }
    },
    [account],
  );

  const deleteAccount = useCallback(async () => {
    const sb = client.current;
    if (!sb) return;
    const { error } = await sb.rpc("delete_my_account");
    if (error) {
      setError("Your account couldn't be deleted just now. Please try again.");
      return;
    }
    await sb.auth.signOut();
    setDialog(null);
  }, []);

  const value = useMemo<AccountContext>(
    () => ({ status, account, error, signIn, signOut, setNotify, deleteAccount, dialog, openDialog: setDialog }),
    [status, account, error, signIn, signOut, setNotify, deleteAccount, dialog],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const OFF: AccountContext = {
  status: "off",
  account: null,
  error: null,
  signIn: async () => undefined,
  signOut: async () => undefined,
  setNotify: async () => undefined,
  deleteAccount: async () => undefined,
  dialog: null,
  openDialog: () => undefined,
};

export function useAccount(): AccountContext {
  return useContext(Ctx) ?? OFF;
}
