# Sign-in: Google, GitHub, Microsoft and Claude

Lumi's welcome screen starts with **Continue with Google** and **Continue with GitHub** (the same two as
eigen), then **Continue with Microsoft** and **Continue with Claude**. Each button shows only when its
client is configured, so a build with just the Google and GitHub clients shows just those two. Signing in tells Lumi who its owner is (owner-only actions in a meeting,
recap emails) and, for Google and Microsoft, lets Lumi read upcoming meetings from the calendar after
a separate "Let Lumi see your upcoming meetings" step that can be skipped.

Contract: [interfaces.md](../architecture/interfaces.md), "v4: final product contract" → "Accounts and
sign-in". Code: `apps/desktop/src-tauri/src/auth/` (Rust), `apps/desktop/src/account/` and
`apps/desktop/src/lib/account.ts` (screens), `services/api/app/account/` and
`services/api/app/companion/calendar_providers.py` (engine).

## Why not Supabase, like eigen

eigen is a static website, so it hands sign-in to Supabase Auth and keeps each reader's record in
Supabase's database. Lumi is an app on the person's own computer and keeps everything there, so it signs in
with Google and GitHub directly: no Supabase project, no account database, nothing to pay for. What is the
same as eigen: the two buttons, PKCE, no passwords anywhere (Google or GitHub confirm who the person is), and
the person's name, email and picture taken from their Google or GitHub account.

## How it works

```
Lumi (desktop)                         browser                     provider (Google / Microsoft / Claude)
  │ discovery document, JWKS ───────────────────────────────────────▶ /.well-known/openid-configuration
  │ listen on 127.0.0.1:<random>/callback (Microsoft: localhost)
  │ open authorize URL (PKCE S256, state, nonce) ──▶ sign in, consent
  │ ◀──────────────── GET /callback?code&state ────┘
  │ code + verifier ─────────────────────────────────────────────────▶ token endpoint
  │ ◀──────── access, refresh and ID token ───────────────────────────┘
  │ ID token checked: signature (RS256 / ES256 from the JWKS, kid + alg), iss, aud/azp, exp, nbf, nonce
  │ refresh token → OS keychain (service ai.lumi.desktop, account <provider>:<sub>)
  │ account list (no secrets) → <app data dir>/accounts.json
  └ PUT /api/account {provider, sub, email, name, picture, calendar: {provider, access_token, expires_at} | null}
```

- **GitHub** is OAuth 2.0 without OpenID Connect, so there is no discovery document, JWKS or ID token. The
  same loopback round trip runs (PKCE S256 + `state`; no `nonce`), the code exchange at
  `https://github.com/login/oauth/access_token` also sends the client secret (GitHub requires it), and Lumi
  then asks `GET https://api.github.com/user` and `GET /user/emails` with the new token. The account is
  `github:<numeric id>` (a login can be renamed, the id cannot), the name is the profile name or the login,
  and the email is the primary verified address (any verified one otherwise, else the public profile
  address, else none). GitHub sends refusals as HTTP 200 with an `error` field; Lumi treats those as
  refusals. Scopes: `read:user user:email` only, nothing about repositories.
- GitHub tokens of OAuth Apps do not expire and come without a refresh token. Lumi keeps the token in the
  keychain only to revoke it at sign-out (`DELETE https://api.github.com/applications/{client_id}/token`,
  HTTP Basic with the client id and secret). GitHub has no calendar, so there is no calendar step.
- The engine never sees a refresh token. It keeps the identity (settings table, row `account`) and the
  calendar access token (memory only), and reads Google Calendar `events.list` on `primary` or Graph
  `/me/calendarView` every 10 minutes into the same event list as ICS calendar links.
- The desktop app pushes the identity after sign-in, at start and whenever the engine restarts (within
  30 s), and a fresh calendar token when less than 10 minutes are left on the one the engine has
  (about every 50 minutes for one-hour tokens).
- Refresh: one at a time per account; Claude and Microsoft rotate refresh tokens and the new one is
  stored before anything else; network errors, HTTP 5xx and 429 are retried twice (after 1 s and 3 s);
  `invalid_grant` is never retried and marks the account "sign in again".
- Sign-out revokes the refresh token where the provider supports it (Google: `revocation_endpoint` of
  its discovery document, else `https://oauth2.googleapis.com/revoke`; Claude: `revocation_endpoint`
  of its discovery document when present, `client_id` + `token`; Microsoft has no revocation: the token
  is forgotten) and deletes the keychain entry.
- **Delete all my data** (Settings > Account) calls `POST /api/account/delete-all-data` (meetings,
  transcripts, notes, artifacts, memory, detections, settings, account; downloaded models too when the
  person ticks the box), then revokes and forgets every account, removes `accounts.json` and opens the
  welcome again.
- Linux needs a Secret Service keyring (GNOME Keyring, KWallet). Without one, Lumi keeps the sign-in in
  memory for the session and Settings > Account says the person may need to sign in again after a
  restart.

## Client IDs

| Variable | Provider | Secret? |
|---|---|---|
| `LUMI_GOOGLE_CLIENT_ID` | Google "Desktop app" OAuth client | no |
| `LUMI_GOOGLE_CLIENT_SECRET` | Google "Desktop app" client secret (Google requires it for desktop clients; it is not confidential) | no, but keep it out of logs |
| `LUMI_GITHUB_CLIENT_ID` | GitHub OAuth App client ID | no |
| `LUMI_GITHUB_CLIENT_SECRET` | GitHub OAuth App client secret (GitHub requires it for the code exchange; GitHub is hidden without it) | see below |
| `LUMI_MICROSOFT_CLIENT_ID` | Entra application (client) ID | no |
| `LUMI_CLAUDE_CLIENT_ID` | Claude Console OAuth app client ID | no |

They are read, in this order, from:

1. `oauth.json` in the app config dir (developer override), for example
   `~/.config/ai.lumi.desktop/oauth.json` (Linux), `~/Library/Application Support/ai.lumi.desktop/oauth.json`
   (macOS), `%APPDATA%\ai.lumi.desktop\oauth.json` (Windows):
   ```json
   {"google": {"client_id": "….apps.googleusercontent.com", "client_secret": "GOCSPX-…"},
    "github": {"client_id": "Ov23li…", "client_secret": "…"},
    "microsoft": {"client_id": "00000000-0000-0000-0000-000000000000"},
    "claude": {"client_id": "…"}}
   ```
2. the environment of the running app;
3. the build environment (`option_env!`), which is how release builds get them.

A provider without a client ID is not shown. Development builds (`debug_assertions`, or `LUMI_DEV=1`)
also show **Continue without an account**. A release build with no provider at all skips the sign-in
screen instead of locking people out (a misconfigured build; the release workflow should fail first,
see below).

### Release CI

Add the four values as repository secrets and pass them to the `tauri build` step of
`.github/workflows/desktop-release.yml`:

```yaml
        env:
          LUMI_GOOGLE_CLIENT_ID: ${{ secrets.LUMI_GOOGLE_CLIENT_ID }}
          LUMI_GOOGLE_CLIENT_SECRET: ${{ secrets.LUMI_GOOGLE_CLIENT_SECRET }}
          LUMI_GITHUB_CLIENT_ID: ${{ secrets.LUMI_GITHUB_CLIENT_ID }}
          LUMI_GITHUB_CLIENT_SECRET: ${{ secrets.LUMI_GITHUB_CLIENT_SECRET }}
          LUMI_MICROSOFT_CLIENT_ID: ${{ secrets.LUMI_MICROSOFT_CLIENT_ID }}
          LUMI_CLAUDE_CLIENT_ID: ${{ secrets.LUMI_CLAUDE_CLIENT_ID }}
```

and, for tagged releases, a check before the build so a release never ships without sign-in:

```bash
for v in LUMI_GOOGLE_CLIENT_ID LUMI_GOOGLE_CLIENT_SECRET LUMI_GITHUB_CLIENT_ID LUMI_GITHUB_CLIENT_SECRET LUMI_MICROSOFT_CLIENT_ID LUMI_CLAUDE_CLIENT_ID; do
  [ -n "${!v}" ] || { echo "::error::$v is not set"; exit 1; }
done
```

Pull-request CI needs none of them: the tests use a local mock provider.

## Registering the clients (Lohitt)

### Google (Google Cloud Console)

1. Create (or pick) a project at <https://console.cloud.google.com/>, e.g. "Lumi".
2. **APIs & Services → Library → Google Calendar API → Enable.**
3. **Google Auth Platform → Branding** (the OAuth consent screen): app name **Lumi**, support email,
   logo (optional; a logo triggers brand verification), home page, privacy policy and terms URLs, the
   authorized domain of those pages, developer contact.
4. **Audience**: user type **External**. While the app is in **Testing**, only the listed test users
   (up to 100) can sign in and their refresh tokens expire after 7 days. Press **Publish app** to go to
   production.
5. **Data access → Add or remove scopes**: `openid`, `.../auth/userinfo.email`,
   `.../auth/userinfo.profile` (non-sensitive) and `https://www.googleapis.com/auth/calendar.events.owned.readonly`
   (**sensitive**).
6. **Clients → Create client → Application type: Desktop app**, name "Lumi desktop". Copy the client ID
   and secret into `LUMI_GOOGLE_CLIENT_ID` / `LUMI_GOOGLE_CLIENT_SECRET`. Desktop clients accept any
   loopback redirect (`http://127.0.0.1:<port>`), so there is nothing to register.
7. **Verification (calendar scope)**: a published app that asks for a sensitive scope must be verified,
   otherwise people see "Google hasn't verified this app" and at most 100 people can grant the scope.
   Submit from **Verification center**: verified domain ownership (Search Console) for the home page
   and privacy policy, a privacy policy that says what Lumi reads from the calendar (titles, times, call
   links, invitees; read only; kept on the computer) and that it does not share it, a scope justification
   ("show upcoming meetings and join them when they start"), and an unlisted YouTube video that shows
   the consent screen with the client ID in the address bar and the feature in use. Review takes days to
   weeks. Sign-in alone (openid/email/profile) works without this.

Google sign-in alone (without the calendar step) needs only steps 1, 3, 4 and 6 and no verification:
`openid email profile` are non-sensitive scopes. If you already made an OAuth client for eigen, make a new
one of type **Desktop app** for Lumi (eigen's is a Web application client for its website; it cannot be
used by a desktop app). Make it in a new Google Cloud project named Lumi, not in eigen's: the app name and
logo on Google's sign-in screen belong to the project, so a client in eigen's project would say "Eigen".

### GitHub (OAuth App)

1. On GitHub: your profile picture → **Settings → Developer settings → OAuth Apps → New OAuth App**
   (<https://github.com/settings/applications/new>). To own it as an organization instead, use the
   organization's **Settings → Developer settings → OAuth Apps**.
2. **Application name:** `Lumi`. **Homepage URL:** Lumi's website, e.g. `https://lohit-swarna.github.io/lumi/`.
   Description and logo are optional (people see them on GitHub's consent page).
3. **Authorization callback URL:** `http://127.0.0.1/callback` (exactly this). Lumi listens on
   `http://127.0.0.1:<random port>/callback`; GitHub allows any port on a loopback callback, but the path must
   match. Leave **Enable Device Flow** off.
4. **Register application**, then **Generate a new client secret**. Copy the **Client ID** into
   `LUMI_GITHUB_CLIENT_ID` and the secret into `LUMI_GITHUB_CLIENT_SECRET` (GitHub shows the secret once).
   This is a separate app from eigen's GitHub OAuth App: eigen's callback goes to Supabase, Lumi's to the
   computer it runs on.
5. Nothing to verify or publish: any GitHub user can sign in straight away. People can remove Lumi's
   access any time at **Settings → Applications → Authorized OAuth Apps**.

About the secret: GitHub calls it a secret, but a desktop app has to carry it inside the app, so anyone with
a copy of Lumi could dig it out (the same is true of Google's desktop secret). What protects people is
that GitHub only sends a code to the person's own computer (loopback callback), PKCE ties the code to the
copy of Lumi that asked for it, and the scopes are read-only profile and email. Keep the secret out of the
repository and logs anyway (it is a repository secret in CI and `oauth.json` locally), and if it ever
leaks in a way you don't like, generate a new one on the app's page and ship an update.

### Microsoft (Entra app registration)

1. <https://entra.microsoft.com/> → **Identity → Applications → App registrations → New registration**.
2. Name **Lumi**; supported account types **Accounts in any organizational directory (any Microsoft
   Entra ID tenant, multitenant) and personal Microsoft accounts (e.g. Skype, Xbox)**.
3. Redirect URI: platform **Public client/native (mobile & desktop)**, `http://localhost`. Then, under
   **Authentication**, add `http://localhost/callback` too (Lumi listens on
   `http://localhost:<random port>/callback`; Entra ignores the port of `localhost` redirects). Do not
   add a client secret: Lumi is a public client using PKCE.
4. **API permissions → Add a permission → Microsoft Graph → Delegated**: `openid`, `email`, `profile`,
   `offline_access`, `User.Read` (sign-in) and `Calendars.Read` (calendar step). All can be consented to
   by the user; organizations that restrict user consent need an admin to grant them once
   (**Grant admin consent**, or the admin consent URL).
5. **Branding & properties**: name, logo, home page, terms and privacy URLs. **Publisher verification**
   (a Microsoft Partner Network ID) removes the "unverified" label and is required by tenants that only
   allow consent to verified publishers.
6. Copy **Application (client) ID** into `LUMI_MICROSOFT_CLIENT_ID`.

Personal accounts sign in with issuer `https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0`;
work accounts with their tenant's id. Lumi checks the ID token's `iss` against the `{tenantid}`
template of the `common` discovery document filled with the token's `tid`. Personal accounts often
carry the address only in `preferred_username`; Lumi uses that when `email` is missing.

### Claude (Claude Console, "Sign in with Claude for individuals", public beta since 2026-12-16)

1. Claude Console → **Admin → Sign in with Claude for individuals → Create app**.
2. Name **Lumi**, logo, home page, privacy policy, terms.
3. Redirect URIs: `http://localhost:*/callback` and `http://127.0.0.1:*/callback` (Lumi uses
   `http://127.0.0.1:<random port>/callback`).
4. Scopes: `openid email profile offline_access`.
5. The app starts in **testing mode**: only up to 10 people added by email can sign in. Add yourself and
   testers, try it, then **Publish** (submit for review) to open it to everyone.
6. Copy the client ID into `LUMI_CLAUDE_CLIENT_ID`. There is no client secret (public client, PKCE).

Endpoints used: discovery `https://identity.anthropic.com/users/.well-known/openid-configuration`
(issuer `https://identity.anthropic.com/users`, JWKS, `revocation_endpoint` when present),
authorize `https://auth.claude.com/oauth/authorize`, token `https://auth.claude.com/v1/oauth/token`
(JSON body). Claude has no calendar: no calendar step for Claude accounts.

## Trying it locally

```bash
mkdir -p ~/.config/ai.lumi.desktop
cat > ~/.config/ai.lumi.desktop/oauth.json <<'EOF'
{"google": {"client_id": "…", "client_secret": "…"}}
EOF
cd apps/desktop && npm run tauri dev
```

Tests (no network, no real provider):

```bash
cd apps/desktop/src-tauri && cargo test --lib auth     # PKCE, JWT (ES256 + RS256), loopback, mock provider end to end (Google, GitHub, Microsoft, Claude styles)
cd apps/desktop && npx vitest run src/lib/account.test.ts src/account
cd services/api && ../../.venv/bin/python -m pytest -q tests/test_account.py tests/test_calendar_providers.py
```

## What is not tested

- Real sign-ins against Google, GitHub, Microsoft and Claude (only a local mock provider is used in tests;
  for GitHub it plays the authorize page, the token endpoint with its HTTP 200 errors, `/user`,
  `/user/emails` and token deletion;
  it speaks both form and JSON token bodies, RS256 and ES256, rotation, 503s and `invalid_grant`).
  Claude's exact token request fields (Lumi sends `state` with the code exchange, like other Claude
  clients) and whether its revocation endpoint takes a form or JSON body (Lumi sends a form, then JSON
  on 400/415) are unverified until the client is registered.
- The OS keychains (macOS Keychain, Windows Credential Manager, Linux Secret Service): tests use an
  in-memory store behind the same trait; the Linux "no keyring" fallback is tested with a failing store.
- Opening the system browser and bringing Lumi's window back to the front.
- Real Google Calendar / Microsoft Graph answers (the mapping is tested with recorded-shape fixtures).
- Microsoft's `[::1]` listener for `localhost` redirects (bound when IPv6 loopback exists; the test
  machine reaches it over 127.0.0.1).
