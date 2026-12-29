import { Bell, Download, LogOut, Trash2, UserRound } from "lucide-react";
import { useState } from "react";
import { useAccount, type Provider } from "../lib/account/AccountProvider";
import { useRelease } from "../lib/release";
import { OS_LABEL, PRIMARY_DOWNLOAD } from "../lib/os";
import { useOS } from "../lib/useOS";
import { GitHubIcon } from "./GitHubIcon";
import { GoogleIcon } from "./GoogleIcon";
import { Mascot } from "./Mascot";
import { Modal } from "./Modal";
import { Tip } from "./Tip";
import { Button, ButtonLink } from "./ui/Button";

function Avatar({ src, name, size = 28 }: { src: string | null; name: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  if (src && !broken) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="rounded-full border border-line object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className="inline-flex items-center justify-center rounded-full bg-violet-soft font-medium text-violet"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {initial}
    </span>
  );
}

/** Header control: nothing while accounts are off, "Sign in" when signed out, the person's picture when in. */
export function AccountButton({ className, compact = false }: { className?: string; compact?: boolean }) {
  const { status, account, openDialog } = useAccount();
  if (status === "off" || status === "loading") return null;
  if (status === "signed-in" && account) {
    return (
      <button
        type="button"
        onClick={() => openDialog("account")}
        aria-label={`Your account (${account.name})`}
        className={"inline-flex h-8 w-8 items-center justify-center rounded-full transition-shadow hover:ring-2 hover:ring-violet/50 " + (className ?? "")}
      >
        <Avatar src={account.avatar} name={account.name} />
      </button>
    );
  }
  if (compact) {
    return (
      <button
        type="button"
        onClick={() => openDialog("sign-in")}
        aria-label="Sign in"
        className={"group relative flex h-9 min-w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-fx/[0.06] hover:text-ink sm:h-10 sm:min-w-10 " + (className ?? "")}
      >
        <UserRound size={18} strokeWidth={1.75} />
        <Tip>Sign in</Tip>
      </button>
    );
  }
  return (
    <Button variant="ghost" size="sm" onClick={() => openDialog("sign-in")} className={className}>
      Sign in
    </Button>
  );
}

function ProviderButton({ provider, onClick, busy }: { provider: Provider; onClick: () => void; busy: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="flex h-11 w-full items-center justify-center gap-3 rounded-full border border-fx/12 bg-fx/[0.05] text-[15px] font-medium text-ink transition-colors duration-150 hover:bg-fx/10 disabled:opacity-60"
    >
      {provider === "google" ? <GoogleIcon size={18} /> : <GitHubIcon size={18} />}
      Continue with {provider === "google" ? "Google" : "GitHub"}
    </button>
  );
}

export function AccountDialogs() {
  const { dialog, openDialog, status } = useAccount();
  if (status === "off") return null;
  return (
    <>
      <Modal open={dialog === "sign-in" && status !== "signed-in"} onClose={() => openDialog(null)} label="Sign in to Lumi">
        <SignInBody />
      </Modal>
      <Modal open={dialog === "account" && status === "signed-in"} onClose={() => openDialog(null)} label="Your Lumi account">
        <AccountBody />
      </Modal>
    </>
  );
}

function SignInBody() {
  const { signIn, error, purpose, wantsMail, setWantsMail } = useAccount();
  const [busy, setBusy] = useState<Provider | null>(null);
  const go = (p: Provider) => {
    setBusy(p);
    signIn(p).finally(() => setBusy(null));
  };
  return (
    <div className="text-center">
      <Mascot size={60} state="asking" className="mx-auto" />
      <h2 className="mt-4 text-[22px] font-semibold tracking-[-0.02em]">{purpose === "download" ? "One click and it's yours" : "Sign in to Lumi"}</h2>
      <p className="mx-auto mt-2 max-w-[320px] text-[14.5px] leading-relaxed text-muted">
        {purpose === "download"
          ? "Continue with the Google or GitHub account you already have. Your download starts right after."
          : "Use the Google or GitHub account you already have. There's no password to make."}
      </p>
      <div className="mt-6 space-y-2.5">
        <ProviderButton provider="google" onClick={() => go("google")} busy={busy !== null} />
        <ProviderButton provider="github" onClick={() => go("github")} busy={busy !== null} />
      </div>
      <label className="mt-5 flex cursor-pointer items-start gap-2.5 text-left text-[13.5px] leading-snug text-muted">
        <input type="checkbox" checked={wantsMail} onChange={(e) => setWantsMail(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--violet)]" />
        <span>Email me when there's a new version of Lumi. Don't worry, we won't spam you.</span>
      </label>
      {error && (
        <p role="alert" className="mt-4 text-[13.5px] text-bad">
          {error}
        </p>
      )}
      <p className="mt-5 text-[12.5px] leading-relaxed text-faint">
        We keep your name, picture and email, and nothing from your meetings. You can delete your account at any time.
      </p>
    </div>
  );
}

function AccountBody() {
  const { account, setNotify, signOut, deleteAccount, error, started } = useAccount();
  const release = useRelease();
  const os = useOS();
  const [confirming, setConfirming] = useState(false);
  if (!account) return null;
  const key = PRIMARY_DOWNLOAD[os];
  const file = release.status === "ready" && key ? release.files[key] : undefined;
  const via = account.provider === "github" ? "GitHub" : account.provider === "google" ? "Google" : "";
  return (
    <div>
      <div className="flex items-center gap-4">
        <Avatar src={account.avatar} name={account.name} size={52} />
        <div className="min-w-0">
          <h2 className="truncate text-[19px] font-semibold tracking-[-0.02em]">{account.name}</h2>
          <p className="truncate text-[13.5px] text-muted">
            {account.email}
            {via && <span className="text-faint"> · {via}</span>}
          </p>
        </div>
      </div>

      <div className="mt-6 rounded-lg border border-line bg-surface-2 p-4">
        {started ? (
          <>
            <p className="text-[14px] font-medium">Your download has started</p>
            <p className="mt-1 text-[13.5px] leading-relaxed text-muted">Open the file when it finishes, then sign in to the app with the same account.</p>
          </>
        ) : file ? (
          <>
            <p className="text-[14px] font-medium">Lumi {release.status === "ready" ? release.version : ""} is ready for {OS_LABEL[os]}</p>
            <ButtonLink href={file} size="md" className="mt-3 w-full">
              <Download size={16} strokeWidth={1.75} /> Download for {OS_LABEL[os]}
            </ButtonLink>
          </>
        ) : (
          <>
            <p className="text-[14px] font-medium">Lumi's first release is on its way</p>
            <p className="mt-1 text-[13.5px] leading-relaxed text-muted">Turn this on and you'll get an email when you can download it.</p>
          </>
        )}
        <label className="mt-4 flex cursor-pointer items-center justify-between gap-4 border-t border-line pt-4">
          <span className="flex items-center gap-2.5 text-[14px]">
            <Bell size={15} strokeWidth={1.75} className="text-violet" />
            Email me when there's a release
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={account.notify}
            onChange={(e) => setNotify(e.target.checked)}
            className="lumi-switch"
          />
        </label>
      </div>

      <p className="mt-4 text-[13px] leading-relaxed text-faint">
        In the Lumi app, sign in with the same {via || "account"} and you're set. Your meetings stay on your computer either way.
      </p>

      {error && (
        <p role="alert" className="mt-3 text-[13.5px] text-bad">
          {error}
        </p>
      )}

      <div className="mt-6 flex items-center justify-between gap-3 border-t border-line pt-5">
        {confirming ? (
          <div className="flex w-full flex-col gap-3">
            <p className="text-[13.5px] text-muted">Delete your Lumi account? Your name, picture and email are removed for good.</p>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}>
                Keep it
              </Button>
              <Button size="sm" className="bg-bad text-white hover:bg-bad/90" onClick={() => deleteAccount()}>
                <Trash2 size={14} strokeWidth={1.75} /> Delete account
              </Button>
            </div>
          </div>
        ) : (
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(true)} className="text-faint">
              Delete account
            </Button>
            <Button variant="secondary" size="sm" onClick={() => signOut()}>
              <LogOut size={14} strokeWidth={1.75} /> Sign out
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
