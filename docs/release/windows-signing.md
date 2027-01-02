# Free signing on every platform

Lumi is free and open source, so it uses only free signing:

| Platform | What the release does | What people see |
|---|---|---|
| Windows | signed with **SignPath Foundation's** open source certificate (free, once SignPath accepts Lumi) | the publisher is shown as *SignPath Foundation*; Smart App Control lets it run; SmartScreen may still say "Windows protected your PC" for a new version until enough people have installed it (*More info* > *Run anyway*) |
| macOS | **ad-hoc** signed (no Apple account) | "Apple could not verify Lumi": open it once, then *System Settings* > *Privacy & Security* > *Open Anyway* (the website's Download page has the steps) |
| Linux | nothing needed | — |
| Android / iOS | Lumi has no phone apps | — |

A Mac app that opens without any question needs Apple's Developer Program (paid, yearly). Homebrew is no
way around it: it is retiring casks that fail Apple's checks and its `--no-quarantine` flag.

## Windows: SignPath Foundation

SignPath Foundation gives open source projects a code signing certificate for free. The certificate is
theirs (the publisher shown is *SignPath Foundation*); Lumi's build is checked to come from this public
repository, and a person approves every release.

### What SignPath asks of the project ([terms](https://signpath.org/terms))

- OSI-approved license, no proprietary parts, actively maintained, already released: Lumi is Apache-2.0, v0.1.0 is out.
- A **code signing policy** on the project's website: `code-signing/` on lohit-swarna.github.io/lumi (branch `code-signing-policy` of the website source).
- Everyone on the team uses **multi-factor sign-in** on GitHub and on SignPath.
- Each signing request is approved by a person (the workflow waits up to 90 minutes per request).
- Files carry a product name and version (Lumi's programs and installers do; the engine gets them from `apps/desktop/scripts/build-sidecar.ps1`).
- SignPath signs only what this repository builds. The bundled third-party programs (llama and Piper folders) keep their own publishers' signatures or none.
- SignPath checks the project's **reputation** (public references). A brand new project may be asked for more; links to Lumi elsewhere (a launch post, reviews, a listing) help.

### Steps (Lohit)

1. Turn on two-factor sign-in on GitHub if it isn't on.
2. Put the code signing policy page live on the website.
3. Apply at [signpath.org/apply](https://signpath.org/apply) (the application text below is a draft).
4. Once accepted, in the SignPath project (suggested slug `lumi`):
   - link the predefined **GitHub.com** trusted build system and install the SignPath GitHub App on `Lohit-Swarna/lumi`;
   - add two artifact configurations with the slugs `programs` and `installers`, pasting
     `.signpath/artifact-configurations/programs.xml` and `installers.xml`;
   - use the `release-signing` policy SignPath sets up, with yourself as approver;
   - create a CI user with *submitter* rights on that policy and copy its API token.
5. In GitHub (*Settings* > *Secrets and variables* > *Actions*): secret `SIGNPATH_API_TOKEN`, variable
   `SIGNPATH_ORGANIZATION_ID` (from SignPath), and `SIGNPATH_PROJECT_SLUG` / `SIGNPATH_POLICY_SLUG` only if
   the slugs differ from `lumi` / `release-signing`.
6. Release as before (push a `v*` tag). The Windows job asks SignPath twice, first for the programs and
   then for the installers: approve each on signpath.io. It then uploads the signed installers to the
   draft release, and the last job adds their updater entries to `latest.json`.

Pull request builds stay unsigned (no approval requests for test builds).

### Draft application text

> **Project:** Lumi, a free, open source meeting companion for Windows and macOS (Linux too). It runs on the
> user's own computer: it notices when a call starts, asks before it joins, and takes notes, answers
> questions and translates.
>
> **Repository:** https://github.com/Lohit-Swarna/lumi (desktop app on the `app` branch; `main` holds the website)
> **Website:** https://lohit-swarna.github.io/lumi/ (code signing policy: https://lohit-swarna.github.io/lumi/code-signing/)
> **License:** Apache-2.0. Bundled components are open source too (listed in `docs/licensing/THIRD_PARTY_LICENSES.md`).
> **Releases:** https://github.com/Lohit-Swarna/lumi/releases (v0.1.0, 2 January 2027)
>
> **What we'd sign:** Lumi's Windows programs (`lumi.exe`, the engine `lumi-api.exe`) and its installers
> (NSIS `setup.exe` and MSI), built on GitHub-hosted runners by `.github/workflows/desktop-release.yml`
> and submitted with `signpath/github-action-submit-signing-request`. Each release is approved by hand.
>
> **Team:** Lohit Swarna (GitHub: Lohit-Swarna), author, reviewer and approver. Two-factor sign-in on GitHub and SignPath.
>
> **Why:** Windows' Smart App Control blocks Lumi's unsigned installer outright, so people can't install it.
