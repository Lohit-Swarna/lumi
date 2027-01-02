# Website sign-in (Google and GitHub)

The website is a static page on GitHub Pages, so its sign-in runs on [Supabase](https://supabase.com)'s free plan:
Supabase Auth handles Google and GitHub, and one small table keeps each person's name, picture and their
"email me when there's a release" choice. No passwords are stored anywhere.

This is separate from the desktop app's sign-in (see `sign-in.md`). People use the same Google or GitHub account in
both, but the website and the app each keep their own session. Nothing from meetings ever reaches the website.

Until `site-config.json` is filled in, the site shows no Sign in button and works as before.

## What is stored

| Where | Holds | Who can read it |
| --- | --- | --- |
| `auth.users` (Supabase) | email, provider, sign-in times | only you, in the Supabase dashboard |
| `public.profiles` | name, picture, provider, release-email choice, join date | the person themselves |

Row-level security in `supabase/website-accounts.sql` limits every row to its owner. The site only uses the public
browser key, which is safe to publish because of those rules. Never put the `service_role` (secret) key in the repo
or the site.

## One-time setup (about 15 minutes)

1. **Make the Supabase project.** Sign in at supabase.com, New project, name it `lumi`, pick a region near you
   (Mumbai for India), Free plan. Note the **Project URL** and the **publishable (anon) key** under
   Project Settings, API Keys.
2. **Make the table.** SQL Editor, New query, paste `supabase/website-accounts.sql`, Run.
3. **Set the site address.** Authentication, URL Configuration:
   - Site URL: `https://lohit-swarna.github.io/lumi/`
   - Redirect URLs: add `https://lohit-swarna.github.io/lumi/**` (and `http://localhost:5173/**` for local work)
4. **GitHub sign-in.** Supabase shows the callback address under Authentication, Sign In / Providers, GitHub:
   `https://<project-ref>.supabase.co/auth/v1/callback`. On GitHub: Settings, Developer settings, OAuth Apps,
   New OAuth App, named **Lumi**. This is a second OAuth App; the app's own one keeps its `127.0.0.1` callback.
   - Homepage URL: `https://lohit-swarna.github.io/lumi/`
   - Authorization callback URL: the Supabase callback above
   - Copy the Client ID, generate a client secret, paste both into Supabase's GitHub provider and turn it on.
5. **Google sign-in.** In Google Cloud Console, in the same `lohit-swarna-lumi` project as the app's client:
   APIs & Services, Credentials, Create credentials, OAuth client ID, **Web application**, named "Lumi website".
   - Authorized JavaScript origins: `https://lohit-swarna.github.io`
   - Authorized redirect URIs: the same Supabase callback
   - Paste the Client ID and secret into Supabase's Google provider and turn it on.
   The consent screen is the one the app already uses, so it shows the name Lumi. While it is in "Testing", only
   test users can sign in; publish it (Audience, Publish app) for everyone.
6. **Switch it on in the site.** Edit `site-config.json` at the top of the `main` branch (on GitHub, the pencil
   icon) and fill in:
   ```json
   { "supabaseUrl": "https://<project-ref>.supabase.co", "supabaseAnonKey": "<publishable key>" }
   ```
   GitHub Pages picks it up within a minute or two. No rebuild needed.

## Release emails

The website only records who asked. To see the list, run this in the Supabase SQL editor:

```sql
select u.email, p.name from public.profiles p join auth.users u on u.id = p.id where p.notify_release;
```

and send the email yourself when a release is out.

## How it works in the code

- `apps/website/src/lib/account/config.ts` reads `site-config.json`; anything that isn't a `*.supabase.co`
  address and a key leaves sign-in off.
- `apps/website/src/lib/account/AccountProvider.tsx` loads the Supabase client only when sign-in is on, signs in
  with the PKCE flow, brings the person back to the same page, and keeps their profile row.
- `apps/website/src/components/AccountUI.tsx` is the Sign in button, the sign-in dialog and the account dialog
  (release email switch, Sign out, Delete account).
- The page's security policy (`vite.config.ts`) allows only `api.github.com`, `*.supabase.co` and the two
  providers' profile-picture hosts.

## Downloads

Separately from sign-in, the site asks GitHub's public API for the newest published release when it loads
(`apps/website/src/lib/release.ts`). Until a release is published, every download says "Coming soon". Once one is,
the buttons point at that release's files (the stable names from the release workflow) without a rebuild.
