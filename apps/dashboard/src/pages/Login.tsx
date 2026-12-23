import { ArrowRight, KeyRound, LockKeyhole } from "lucide-react";
import { motion } from "motion/react";
import { useState, type FormEvent } from "react";
import { LogoMark } from "../components/Logo";
import { Button } from "../components/ui/button";
import { Field, Input } from "../components/ui/input";
import { api, ApiError, errorMessage, setToken } from "../lib/api";

export default function LoginPage({ passwordLogin, onSignedIn }: { passwordLogin: boolean; onSignedIn: () => void }) {
  const [mode, setMode] = useState<"password" | "token">(passwordLogin ? "password" : "token");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    setError("");
    try {
      if (mode === "password") {
        const r = await api.login(value);
        setToken(r.token);
      } else {
        setToken(value.trim());
        await api.meetings(); // validates the token
      }
      onSignedIn();
    } catch (err) {
      if (mode === "token") setToken("");
      setError(err instanceof ApiError && err.status === 401 ? (mode === "password" ? "That password is not correct." : "That token was not accepted.") : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-bg px-4 py-16">
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }} className="w-full max-w-[360px]">
        <div className="mb-8 flex flex-col items-center text-center">
          <LogoMark className="size-11" />
          <h1 className="mt-5 text-[19px] font-semibold tracking-[-0.015em]">Sign in to MeetMind AI</h1>
          <p className="mt-1.5 text-[13px] text-muted">This server is protected. {mode === "password" ? "Enter the admin password." : "Paste an API token."}</p>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-lg border border-line bg-surface-1 p-5">
          <Field label={mode === "password" ? "Password" : "API token"} hint={mode === "token" ? <>The value of <code className="text-fg">MA_API_TOKEN</code> on the server.</> : undefined}>
            {(id) => (
              <Input id={id} type="password" autoFocus autoComplete={mode === "password" ? "current-password" : "off"} icon={mode === "password" ? <LockKeyhole /> : <KeyRound />} value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={!!error} />
            )}
          </Field>
          {error && <p role="alert" className="text-[12.5px] text-bad">{error}</p>}
          <Button type="submit" variant="primary" size="lg" className="w-full flex-row-reverse" loading={busy} icon={<ArrowRight />}>Continue</Button>
        </form>
        <div className="mt-4 text-center text-[12.5px] text-muted">
          {mode === "password" ? (
            <button type="button" className="hover:text-fg" onClick={() => { setMode("token"); setValue(""); setError(""); }}>Use an API token instead</button>
          ) : passwordLogin ? (
            <button type="button" className="hover:text-fg" onClick={() => { setMode("password"); setValue(""); setError(""); }}>Sign in with the admin password</button>
          ) : null}
        </div>
        <p className="mt-10 text-center text-[11.5px] text-faint">Sessions last 7 days. The token is stored in this browser only.</p>
      </motion.div>
    </div>
  );
}
