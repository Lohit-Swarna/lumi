// The first onboarding screens (v4): "Continue with Google / GitHub / Microsoft / Claude", the wait for the
// browser, and "Let Lumi see your upcoming meetings" (Google / Microsoft) with Skip. The host page
// (onboarding.ts) renders these views and passes clicks on [data-acct] here.
import "./account.css";
import {
  activeAccount,
  continueLabel,
  displayName,
  friendlyError,
  initials,
  nextStepAfterSignIn,
  providerGlyph,
  providerName,
  welcomeDone,
  CALENDAR_PROMISES,
  CALENDAR_READS,
  type Account,
  type AuthView,
  type ProviderId,
} from "../lib/account";
import { call, esc, on } from "../lib/tauri";

export const acct = {
  view: null as AuthView | null,
  waiting: null as ProviderId | "calendar" | null,
  error: "",
  showProviders: false,
};

export interface AccountHost {
  render(): void;
  go(step: string): unknown;
}

export async function loadAuth(): Promise<AuthView | null> {
  acct.view = await call<AuthView>("auth_state").catch(() => acct.view);
  return acct.view;
}

/** Keep the view in step with the app (another window signed in or out). */
export async function watchAuth(render: () => void) {
  await on<AuthView>("lumi://account", (v) => {
    acct.view = v;
    render();
  });
}

/** Where "Get started" leads once someone is signed in. */
export function nextAfterWelcome(): string {
  const a = activeAccount(acct.view);
  return a ? nextStepAfterSignIn(a) : "privacy";
}

/** The welcome step may go on (signed in, or no sign-in needed). Unknown (no app): yes. */
export function canLeaveWelcome(): boolean {
  return acct.view == null || welcomeDone(acct.view);
}

function providerButtons(v: AuthView): string {
  return `<div class="signin">${v.providers
    .map(
      (p, i) => `<button class="btn ${i === 0 ? "btn-primary" : ""} btn-lg" data-acct="signin" data-provider="${p.id}" ${acct.waiting ? "disabled" : ""} ${i === 0 ? "autofocus" : ""}>
        ${providerGlyph(p.id)}<span class="grow">${esc(continueLabel(p.id))}</span></button>`,
    )
    .join("")}</div>`;
}

function who(a: Account): string {
  return `<div class="who"><span class="avatar" aria-hidden="true">${esc(initials(a))}</span>
    <span class="grow"><b>${esc(displayName(a))}</b><small class="muted">${esc(a.email || `${providerName(a.provider)} account`)}</small></span></div>`;
}

/** The first screen. `orb` is the big mascot SVG; `legacy` is the welcome without accounts. */
export function welcomeView(orb: string, legacy: () => string): string {
  const v = acct.view;
  if (!v) return legacy();
  const a = activeAccount(v);
  const hero = (body: string) => `<div class="hero">
    <div class="hero-orb">${orb}</div>
    <h1>Hi, I'm Lumi.</h1>
    <p class="lede">Your meeting companion. Private by design.</p>
    ${body}
  </div>`;
  if (acct.waiting && acct.waiting !== "calendar") {
    return hero(`<div class="signin-wait">
      <p class="waiting"><span class="spinner"></span> Finish signing in in your browser.</p>
      <p class="muted small">We opened ${esc(providerName(acct.waiting))} in your browser. When you're done there, come back here.</p>
      <div class="nav"><button class="btn btn-ghost" data-acct="cancel">Cancel</button>
        <button class="btn" data-acct="signin" data-provider="${acct.waiting}" data-again="1">Open the page again</button></div>
    </div>`);
  }
  if (a && !acct.showProviders) {
    return hero(`${who(a)}
      ${acct.error ? `<p class="error">${esc(acct.error)}</p>` : ""}
      <div class="nav"><button class="btn btn-primary btn-lg" data-acct="continue" autofocus>Get started</button></div>
      ${v.providers.length ? `<p class="small muted"><button class="link" data-acct="other">Use another account</button></p>` : ""}`);
  }
  if (!v.providers.length) {
    // nothing to sign in with (a development copy): the welcome as before
    return hero(`<p class="muted">I sit quietly on the edge of your screen. When a meeting starts, I ask before I join, then take notes, answer questions with sources and translate, all on this computer.</p>
      <div class="nav"><button class="btn btn-primary btn-lg" data-acct="skip" autofocus>Get started</button></div>`);
  }
  return hero(`${providerButtons(v)}
    ${acct.error ? `<p class="error" role="alert">${esc(acct.error)}</p>` : ""}
    <p class="muted signin-note">Signing in tells Lumi who you are, so it knows which requests in a meeting are yours. Your meetings stay on this computer.</p>
    ${a ? `<p class="small"><button class="link" data-acct="back-to-account">Keep using ${esc(displayName(a))}</button></p>` : ""}
    ${v.can_skip && !a ? `<p class="small"><button class="link" data-acct="skip">Continue without an account</button></p>` : ""}`);
}

/** "Let Lumi see your upcoming meetings". */
export function calendarView(): string {
  const a = activeAccount(acct.view);
  const name = a ? providerName(a.provider) : "your";
  const waiting = acct.waiting === "calendar";
  return `<div class="page">
    <p class="eyebrow">Your calendar</p>
    <h1>Let Lumi see your upcoming meetings</h1>
    <p class="muted lead">Then Lumi can be ready when a meeting on your ${esc(name)} calendar starts, and you can choose which meetings it joins.</p>
    <p><b>Lumi reads:</b></p>
    <ul class="reads">${CALENDAR_READS.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
    <div class="promise">${CALENDAR_PROMISES.map((p) => `<span>${esc(p)}</span>`).join("")}</div>
    ${waiting ? `<p class="waiting"><span class="spinner"></span> Finish in your browser, then come back here.</p>` : ""}
    ${acct.error ? `<p class="error" role="alert">${esc(acct.error)}</p>` : ""}
    <div class="nav">
      ${waiting ? `<button class="btn btn-ghost" data-acct="cancel">Cancel</button>` : `<button class="btn btn-ghost" data-acct="back">Back</button>`}
      <button class="btn" data-acct="calendar-skip" ${waiting ? "disabled" : ""}>Skip</button>
      <button class="btn btn-primary btn-lg" data-acct="calendar-allow" ${waiting ? "disabled" : ""} autofocus>Allow</button>
    </div>
  </div>`;
}

let attempt = 0;

async function signIn(provider: ProviderId, host: AccountHost) {
  const mine = ++attempt;
  acct.waiting = provider;
  acct.error = "";
  host.render();
  try {
    const a = await call<Account>("auth_sign_in", { provider });
    if (mine !== attempt) return;
    acct.waiting = null;
    acct.showProviders = false;
    await loadAuth();
    await host.go(nextStepAfterSignIn(a));
  } catch (e) {
    // "Open the page again" started a newer attempt, which cancelled this one: nothing to show
    if (mine !== attempt) return;
    acct.waiting = null;
    acct.error = friendlyError(e, provider);
    host.render();
  }
}

/** Handle a click; true when it was an account action. */
export async function onAccountClick(target: HTMLElement, host: AccountHost): Promise<boolean> {
  const el = target.closest<HTMLElement>("[data-acct]");
  if (!el) return false;
  const act = el.dataset.acct;
  switch (act) {
    case "signin": {
      void signIn(el.dataset.provider as ProviderId, host);
      return true;
    }
    case "cancel":
      attempt++;
      await call("auth_cancel").catch(() => {});
      acct.waiting = null;
      host.render();
      return true;
    case "continue":
      acct.error = "";
      await host.go(nextAfterWelcome());
      return true;
    case "other":
      acct.showProviders = true;
      host.render();
      return true;
    case "back-to-account":
      acct.showProviders = false;
      host.render();
      return true;
    case "skip":
      await call("auth_continue_without_account").catch(() => {});
      await loadAuth();
      await host.go("privacy");
      return true;
    case "back":
      acct.error = "";
      await host.go("welcome");
      return true;
    case "calendar-allow":
      acct.waiting = "calendar";
      acct.error = "";
      host.render();
      try {
        await call<Account>("auth_calendar_consent", { account: null });
        acct.waiting = null;
        await loadAuth();
        await host.go("privacy");
      } catch (e) {
        acct.waiting = null;
        acct.error = friendlyError(e, activeAccount(acct.view)?.provider);
        host.render();
      }
      return true;
    case "calendar-skip":
      await call("auth_calendar_skip", { account: null }).catch(() => {});
      await loadAuth();
      await host.go("privacy");
      return true;
  }
  return false;
}
