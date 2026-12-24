// Settings > Account (v4): who is signed in, the calendar, switching accounts, signing in another,
// signing out and "Delete all my data". The main window (main.ts) renders accountSection() and
// passes clicks and changes here.
import "./account.css";
import {
  activeAccount,
  calendarLine,
  continueLabel,
  displayName,
  friendlyError,
  hasCalendar,
  initials,
  otherAccounts,
  providerGlyph,
  providerName,
  signedInWith,
  DELETE_ALL,
  type Account,
  type AuthView,
  type EngineAccount,
  type ProviderId,
} from "../lib/account";
import { api, call, esc, on } from "../lib/tauri";

export const acctSettings = {
  view: null as AuthView | null,
  engine: null as EngineAccount | null,
  waiting: null as string | null, // provider id, "calendar" or "delete"
  error: "",
  message: "",
  confirmDelete: false,
  deleteModels: false,
  adding: false,
};

export async function loadAccountSection() {
  const [view, engine] = await Promise.all([
    call<AuthView>("auth_state").catch(() => acctSettings.view),
    api<EngineAccount>("GET", "/api/account").catch(() => null),
  ]);
  acctSettings.view = view;
  acctSettings.engine = engine;
}

export async function watchAccountSection(render: () => void) {
  await on<AuthView>("lumi://account", (v) => {
    acctSettings.view = v;
    render();
  });
}

function flash() {
  const s = acctSettings;
  if (s.error) return `<div class="flash flash-error" role="alert">${esc(s.error)}</div>`;
  if (s.message) return `<div class="flash" role="status">${esc(s.message)}</div>`;
  return "";
}

function avatar(a: Account) {
  return `<span class="avatar" aria-hidden="true">${esc(initials(a))}</span>`;
}

function providerButtons(v: AuthView, primary: boolean) {
  const busy = acctSettings.waiting != null;
  return `<div class="row-actions">${v.providers
    .map((p, i) => `<button class="btn ${primary && i === 0 ? "btn-primary" : ""}" data-acct-set="signin" data-provider="${p.id}" ${busy ? "disabled" : ""}>${providerGlyph(p.id)}${esc(continueLabel(p.id))}</button>`)
    .join("")}</div>`;
}

function waitingLine() {
  const w = acctSettings.waiting;
  if (!w || w === "delete") return "";
  return `<p class="waiting small"><span class="spinner"></span> Finish in your browser, then come back here. <button class="link" data-acct-set="cancel">Cancel</button></p>`;
}

function deleteDialog() {
  if (!acctSettings.confirmDelete) return "";
  const busy = acctSettings.waiting === "delete";
  return `<div class="modal-backdrop" data-acct-set="close-delete-backdrop"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="del-title">
    <h2 id="del-title">${esc(DELETE_ALL.title)}</h2>
    <p class="muted">${esc(DELETE_ALL.body)}</p>
    <label class="check"><input type="checkbox" data-acct-field="delete-models" ${acctSettings.deleteModels ? "checked" : ""} ${busy ? "disabled" : ""}/><span>${esc(DELETE_ALL.models)}</span></label>
    <div class="row-actions">
      <button class="btn btn-ghost" data-acct-set="close-delete" ${busy ? "disabled" : ""}>Cancel</button>
      <button class="btn btn-danger" data-acct-set="delete-all" ${busy ? "disabled" : ""}>${busy ? "Deleting\u2026" : esc(DELETE_ALL.confirm)}</button>
    </div>
  </div></div>`;
}

export function accountSection(): string {
  const v = acctSettings.view;
  if (!v) return `<h1>Account</h1><p class="muted">Loading\u2026</p>`;
  const a = activeAccount(v);
  const others = otherAccounts(v);
  let body = "";
  if (a) {
    const cal = calendarLine(a, acctSettings.engine);
    const calButton = !hasCalendar(a.provider)
      ? ""
      : a.needs_sign_in
        ? `<button class="btn btn-primary" data-acct-set="signin" data-provider="${a.provider}">Sign in again</button>`
        : a.calendar === "granted"
          ? `<button class="btn" data-acct-set="calendar-off">Stop</button>`
          : `<button class="btn btn-primary" data-acct-set="calendar-allow">Allow</button>`;
    body += `<div class="who">${avatar(a)}<span class="grow"><b>${esc(displayName(a))}</b><small class="muted">${esc(a.email)}${a.email ? " \u00b7 " : ""}${esc(signedInWith(a))}</small></span>
        <span class="actions"><button class="btn" data-acct-set="sign-out" data-account="${esc(a.id)}">Sign out</button></span></div>
      ${a.needs_sign_in && !hasCalendar(a.provider) ? `<p class="acct-warn small">Please sign in again. <button class="link" data-acct-set="signin" data-provider="${a.provider}">Sign in</button></p>` : ""}
      ${hasCalendar(a.provider) ? `<h2>Calendar</h2>
      <div class="group"><div class="toggle"><span><b>Upcoming meetings</b><small class="${cal.warn ? "acct-warn" : "muted"}">${esc(cal.text)}</small></span>${calButton}</div></div>` : ""}`;
  } else {
    body += `<p class="muted">${v.without_account ? "You're using Lumi without an account." : "Nobody is signed in."} Sign in so Lumi knows which requests in a meeting are yours.</p>
      ${v.providers.length ? providerButtons(v, true) : `<p class="muted small">Signing in isn't available in this version of Lumi.</p>`}`;
  }
  if (others.length) {
    body += `<h2>Other accounts on this computer</h2><div class="acct-list">${others
      .map(
        (o) => `<div class="who">${avatar(o)}<span class="grow"><b>${esc(displayName(o))}</b><small class="muted">${esc(o.email)}${o.email ? " \u00b7 " : ""}${esc(providerName(o.provider))}</small></span>
        <span class="actions"><button class="btn" data-acct-set="switch" data-account="${esc(o.id)}">Use this account</button><button class="btn btn-ghost" data-acct-set="sign-out" data-account="${esc(o.id)}">Sign out</button></span></div>`,
      )
      .join("")}</div>`;
  }
  if (a && v.providers.length) {
    body += acctSettings.adding
      ? `<h2>Add another account</h2>${providerButtons(v, false)}`
      : `<p class="small"><button class="link" data-acct-set="add">Sign in with another account</button></p>`;
  }
  const warn = v.keychain_warning
    ? `<p class="acct-warn small">Lumi couldn't use this computer's password storage, so you may need to sign in again after a restart.</p>`
    : "";
  return `<h1>Account</h1>
    <p class="muted lead">Who uses Lumi on this computer.</p>
    ${body}
    ${waitingLine()}
    ${warn}
    ${flash()}
    <div class="danger-zone">
      <b>Delete all my data</b>
      <p class="muted small">Deletes your meetings, notes, everything Lumi remembers and your settings, and signs you out on this computer.</p>
      <button class="btn btn-danger" data-acct-set="open-delete">Delete all my data</button>
    </div>
    ${deleteDialog()}`;
}

async function run(render: () => void, waiting: string | null, fn: () => Promise<unknown>, ok: string, provider?: ProviderId | null) {
  const s = acctSettings;
  s.error = "";
  s.message = "";
  s.waiting = waiting;
  render();
  try {
    await fn();
    s.message = ok;
  } catch (e) {
    s.error = friendlyError(e, provider);
  } finally {
    s.waiting = null;
    await loadAccountSection();
    render();
  }
}

/** Handle a click in the section; true when it was ours. */
export async function onAccountSettingsClick(target: HTMLElement, render: () => void): Promise<boolean> {
  const el = target.closest<HTMLElement>("[data-acct-set]");
  if (!el) return false;
  const s = acctSettings;
  const act = el.dataset.acctSet;
  if (act === "close-delete-backdrop" && target !== el) return true; // a click inside the dialog
  switch (act) {
    case "signin": {
      const p = el.dataset.provider as ProviderId;
      await run(render, p, async () => {
        await call("auth_sign_in", { provider: p });
        s.adding = false;
      }, "Signed in", p);
      return true;
    }
    case "cancel":
      await call("auth_cancel").catch(() => {});
      return true;
    case "add":
      s.adding = true;
      render();
      return true;
    case "switch":
      await run(render, null, () => call("auth_switch", { account: el.dataset.account }), "Switched account");
      return true;
    case "sign-out":
      await run(render, null, () => call("auth_sign_out", { account: el.dataset.account }), "Signed out");
      return true;
    case "calendar-allow":
      await run(render, "calendar", () => call("auth_calendar_consent", { account: null }), "Lumi can now see your upcoming meetings", activeAccount(s.view)?.provider);
      return true;
    case "calendar-off":
      await run(render, null, () => call("auth_calendar_skip", { account: null }), "Lumi no longer sees your calendar");
      return true;
    case "open-delete":
      s.confirmDelete = true;
      s.deleteModels = false;
      render();
      return true;
    case "close-delete":
    case "close-delete-backdrop":
      if (s.waiting === "delete") return true;
      s.confirmDelete = false;
      render();
      return true;
    case "delete-all":
      s.error = "";
      s.waiting = "delete";
      render();
      try {
        await call("auth_delete_all_data", { models: s.deleteModels });
        s.confirmDelete = false;
        s.message = DELETE_ALL.done;
      } catch (e) {
        s.error = friendlyError(e);
        s.confirmDelete = false;
      } finally {
        s.waiting = null;
        await loadAccountSection();
        render();
      }
      return true;
  }
  return false;
}

export function onAccountSettingsChange(target: HTMLElement): boolean {
  if (target instanceof HTMLInputElement && target.dataset.acctField === "delete-models") {
    acctSettings.deleteModels = target.checked;
    return true;
  }
  return false;
}
