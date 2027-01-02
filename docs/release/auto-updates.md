# Auto-updates: the update key

Installed copies of Lumi check `https://github.com/Lohit-Swarna/lumi/releases/latest/download/latest.json`
45 seconds after they start and then once a day. When a newer version is there, they download it in the
background, check its signature against the public key built into the app, and offer "Restart to update".

A release only does this when the repository has an **update key**. Without one, the release workflow
builds an app that never checks for updates, and it warns about it on every tagged build.

The key is a pair:

| Where | Name | What goes in |
| --- | --- | --- |
| Repository secret | `TAURI_SIGNING_PRIVATE_KEY` | the whole private key file (`lumi-updater.key`) |
| Repository secret | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | the password you chose for it |
| Repository variable | `LUMI_UPDATER_PUBKEY` | the whole public key file (`lumi-updater.key.pub`) |

The public key is compiled into every build, so **keep the private key and its password safe and never
replace them**: copies that trust one key can't install updates signed with another. If the key is lost,
everyone has to download Lumi again by hand once.

## Setting it up (once)

You need Node.js (any recent LTS) on your own computer. Make the key there, not on a shared machine.

1. Make the key pair. Pick a password when it asks (don't leave it empty).

   macOS / Linux:

   ```sh
   mkdir -p ~/.lumi && npx @tauri-apps/cli signer generate -w ~/.lumi/lumi-updater.key
   ```

   Windows (PowerShell):

   ```powershell
   mkdir -Force $HOME\.lumi; npx @tauri-apps/cli signer generate -w $HOME\.lumi\lumi-updater.key
   ```

   This writes `lumi-updater.key` (private) and `lumi-updater.key.pub` (public).

2. Put them in the repository: **Settings > Secrets and variables > Actions**.
   - **Secrets** tab, **New repository secret**: `TAURI_SIGNING_PRIVATE_KEY` with the whole text of
     `lumi-updater.key`, then `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` with the password.
   - **Variables** tab, **New repository variable**: `LUMI_UPDATER_PUBKEY` with the whole text of
     `lumi-updater.key.pub`.

   Or with the GitHub CLI, from the folder with the key:

   ```sh
   gh secret set TAURI_SIGNING_PRIVATE_KEY -R Lohit-Swarna/lumi < lumi-updater.key
   gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD -R Lohit-Swarna/lumi   # asks for the password
   gh variable set LUMI_UPDATER_PUBKEY -R Lohit-Swarna/lumi < lumi-updater.key.pub
   ```

3. Save `lumi-updater.key` and the password in your password manager, then delete the file from the
   computer if you like. The public key can stay anywhere; it is not a secret.

## What the release workflow checks

- **Update key check** (every build, before the long part): both halves are there and belong together.
  It signs a small file with the secret and verifies it with the variable, so a mismatch fails in a
  minute instead of shipping an app that refuses its own updates.
- **Check update signatures** (every build): each update file the bundler signed (`.app.tar.gz`,
  `-setup.exe`, `.msi`, `.AppImage`, …) verifies against `LUMI_UPDATER_PUBKEY`, after any Windows
  signing has changed the installers.
- **Check latest.json on the draft release** (tags): downloads `latest.json` and every file it names
  from the draft release and checks the version, that each address points at this release, and each
  signature, the same way the installed app does.

The checker is `apps/desktop/scripts/verify-update-signature.mjs` (tests: `node --test
apps/desktop/scripts/verify-update-signature.test.mjs`).

## Making a release that updates

1. Push a tag such as `v0.1.1` on the commit to release. The workflow builds every installer, the update
   files and `latest.json`, and puts them on a **draft** release.
2. When all jobs are green, open the draft on the Releases page, read it over and **Publish** it.
   Publishing makes it the latest release, and installed copies find it within a day (or at once with
   Settings > About > "Check for updates").

Copies installed from a release built without the key (0.1.0) never look for updates. People on 0.1.0
have to download the new version from the website once; from then on it updates itself.

## Checking a published release by hand

```sh
curl -sL https://github.com/Lohit-Swarna/lumi/releases/latest/download/latest.json
```

shows the version and one entry per platform (`darwin-aarch64`, `darwin-x86_64`, `windows-x86_64`,
`linux-x86_64`, …).
