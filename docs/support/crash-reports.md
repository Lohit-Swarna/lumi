# Crash reports, quick fixes and getting help

Lumi's promise is that nothing leaves the computer without the person's say-so. Support follows the same
rule: Lumi never sends anything by itself. It writes a short crash report on the computer, shows it, and the
person decides whether to post it.

## What people see

1. **After the first crash**, the dashboard shows a banner: *"Lumi closed unexpectedly. Want to help fix
   it?"* with **Yes, show me** and **No thanks**. This is the only time Lumi asks.
   - *Yes* turns crash reports on and opens the report.
   - *No thanks* turns them off, deletes the saved report, and Lumi keeps none from then on.
2. **With crash reports on**, each new crash brings a smaller banner: *"Lumi saved a crash report"* with
   **Look at it** and **Not now** (the report stays on the Help page).
3. **The report window** shows the whole report, word for word what would be posted, with three buttons:
   - **Report on GitHub** opens GitHub's new-issue page with the report filled in (the *Crash report*
     form). The person can edit it there and nothing is posted until they press Submit. It needs a free
     GitHub account, and issues are public; the window says both.
   - **Copy** puts the text on the clipboard, for email or anywhere else.
   - **Delete** removes it.
4. **Settings > Privacy & data > Crash reports** and the **Help** page change the choice at any time.

## What a report holds, and what it never holds

| In the report | Never in the report |
|---|---|
| Lumi's version and the engine's version | Anything said or typed in a meeting: transcripts, notes, answers, chat |
| Operating system, its version, processor type | Audio (Lumi stores none anyway) |
| The error's type (for example `ValueError`, `panic`, `exit code 1`) | The engine's error messages (they can quote what was said) |
| Code locations on the way to the error (`app/speech/stt.py:140 in transcribe`) | Names, email addresses, meeting links, calendar events |
| The kind of request it happened in, as a pattern (`POST /api/meetings/{meeting_id}/ask`) | Ids, settings, tokens, keys, file contents |
| How many times it happened and when | The home folder or user name (replaced by `~` and `<user>`) |

The desktop app's own panic text is included (it is written by Lumi's code, for example
`index out of bounds`), after scrubbing. Every field is scrubbed twice, once when written and again when
listed (`services/api/app/support/redact.py`): home folders, user names, email addresses, links, IP
addresses, and anything that looks like a key or token.

## Where they come from

| Source | What is caught | Code |
|---|---|---|
| Engine | Errors nobody handled in a request, a background task or a thread | `services/api/app/support/crash.py` (`CrashCaptureMiddleware`, `install_hooks`, `asyncio_handler`) |
| Engine | Hard crashes inside native libraries (speech, models): `faulthandler` writes a fault log, turned into a report on the next start | `CrashStore.enable_fault_log` / `collect_fault_log` |
| Desktop app | Panics | `apps/desktop/src-tauri/src/crash.rs` (`install_panic_hook`) |
| Desktop app | The engine stopping unexpectedly (exit code or signal; signal 9 usually means out of memory). Hard crashes the engine reports itself, clean exits and the *Restart Lumi* quick fix (exit code 75) are skipped | `crash::record_engine_exit`, called from `sidecar.rs` |

Reports are JSON files in `<data dir>/crash-reports/` (the same folder for both, schema 1). The same
crash within a day is counted, not repeated. At most 20 are kept, none older than 30 days. While crash
reports are off the engine deletes them all and leaves a `.off` file, and the desktop app writes nothing.

## API (engine, needs the API token like every other route)

| Route | |
|---|---|
| `GET /api/support/crash-reports` | `{preference, ask, offer, reports}`. `ask`: a crash is waiting and the person hasn't answered yet. `offer`: they said yes and a new report is waiting |
| `GET /api/support/crash-reports/{id}` | `{report, text, issue_url, issue_has_everything}`. `text` is what the issue will contain |
| `POST /api/support/crash-reports/{id}/state` | `{"state": "sent" \| "kept" \| "new"}` |
| `DELETE /api/support/crash-reports[/{id}]` | delete one or all |
| `GET /api/support/about` | versions and system for a "Report a problem" issue (no content) plus its link |
| `POST /api/support/restart-engine` | desktop only: the engine shuts down cleanly and the app starts it again |
| `PUT /api/settings` `{"privacy": {"crash_reports": "on" \| "off"}}` | the choice (`not_asked` until answered) |

The GitHub repository the links point to is `MA_SUPPORT_REPO` (default `Lohit-Swarna/lumi`).

## Quick fixes (dashboard > Help)

- **Restart Lumi** (desktop app): fixes most "stuck" states without quitting the app.
- **Finish the download / Check every part**: resumes an unfinished first setup, or opens System health,
  which names the part that isn't working and how to fix it.
- **Try a practice meeting**: Lumi joins the built-in pretend meeting, to check joining, listening, notes
  and answers end to end without a real call.
- **Report a problem on GitHub**: opens the *Something isn't working* form with versions and system filled in.

## For the developer: turning a report into a fix

1. New issues from the app use the *Crash report* form (label `crash`; create the label once under
   Issues > Labels so GitHub can apply it). The title names the error type; the **Where** block's last
   line is where it broke.
2. Reproduce with the engine's tests where possible (`services/api/tests`), fix on a branch from `app`,
   and add a test.
3. Quick fix release: merge the fix into `app`, then tag a patch version on `app` (`v0.1.0` -> `v0.1.1`).
   The release workflow sets that version everywhere (`apps/desktop/scripts/set-version.mjs`), builds every
   installer into a draft release, and you check it and publish. With the update key set up, installed
   copies update themselves; without it, people download the new version from the website.
4. Reply on the issue with the version that has the fix and close it.
