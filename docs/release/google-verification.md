# Google verification for Lumi's calendar step

Anyone can sign in to Lumi with Google today (`openid email profile` need no review). The calendar step
asks for `https://www.googleapis.com/auth/calendar.events.owned.readonly` ("View events on calendars you
own"), a **sensitive** scope. Until Google
verifies the app, only the test users on the consent screen (up to 100) can grant it, everyone else sees
"Google hasn't verified this app", and test users' access lapses after 7 days. Sensitive scopes need a
review of the consent screen, the website, the privacy policy, a scope justification and a demo video. They
don't need the paid security assessment (that is only for restricted scopes such as Gmail or Drive).

Google Cloud project: **lohit-swarna-lumi**. Everything below is in the Google Cloud console under
**Google Auth Platform**.

## 1. The website has to be on a domain you own (decide first)

Google's rules: "The homepage must be hosted on a verified domain you own" and the privacy policy must be
on that domain too. Lumi's site is at `lohit-swarna.github.io`. You can verify that address in Search
Console (URL-prefix property with an HTML file), but in December 2026 Google's reviewers turned down
github.io home pages with "The website your homepage depends on is not registered to you", even after a
Search Console check, and developers there were told to move to their own domain. Earlier github.io apps
did pass, so it is not certain, just likely.

Two ways:

- **Own domain (recommended)**: buy a domain (about USD 10 to 15 a year, for example `getlumi.app` or
  `lumi-meetings.in`; pick one that is free), point it at GitHub Pages, verify it in Search Console as a
  Domain property (a DNS TXT record), and move the site there. I can make the site, the app's links and the
  extension's Download link use the new address in one change once you tell me the domain.
- **Try github.io first**: in Search Console add the URL-prefix property `https://lohit-swarna.github.io/lumi/`,
  choose "HTML file", and send me the file name Google gives you (like `google1234abcd.html`); I'll add it
  to the site. If Google's review comes back with "not registered to you", switch to your own domain.

## 2. Branding page

| Field | Value |
| --- | --- |
| App name | Lumi |
| User support email | an address you read (the consent screen shows it) |
| App logo | leave empty for now (a logo adds a separate brand check; add it after approval) |
| Application home page | `https://lohit-swarna.github.io/lumi/` (or the new domain) |
| Application privacy policy link | `https://lohit-swarna.github.io/lumi/privacy/` |
| Application terms of service link | optional; leave empty |
| Authorized domains | `lohit-swarna.github.io` (or the new domain) |
| Developer contact | your email |

The privacy page's written policy (Privacy page, section "Privacy policy") has what Google checks: what
Lumi reads from Google, how it's used, where it's kept and protected, that it's not shared, how to delete
it and take access back, that it isn't used to train AI models, and the Limited Use statement with the link
to Google's policy. The home page links it in the footer and in its plain HTML.

## 3. Data access page

Scopes: `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`,
`https://www.googleapis.com/auth/calendar.events.owned.readonly` (the narrowest scope that gives event times and
meeting links; Lumi asks for this one from the next release on, not the broader `calendar.events.readonly`).

**How will the scopes be used?** (paste for `calendar.events.owned.readonly`)

```
Lumi is a desktop meeting companion (Windows, Mac, Linux). When the user connects their Google Calendar in Lumi's settings, Lumi reads the events on the user's primary calendar from one day back to two days ahead. It uses each event's title, start and end time, the video meeting link (Google Meet, Microsoft Teams or Zoom) and the organizer's and guests' email addresses to:
1. show the user's upcoming meetings in Lumi,
2. recognise a meeting when it starts, so Lumi can ask the user "Hey, can I join in?" or, if the user chose "Join meetings on my calendar", join it to take notes,
3. tell whether people from outside the user's organization are in the meeting, so Lumi can ask before joining those.
Access is read-only; Lumi never creates, changes or deletes calendar data. The events are read directly from the Google Calendar API on the user's computer and stay there; they are never sent to our servers or any third party (Lumi has no servers). The refresh token is kept in the operating system's credential store and revoked when the user signs out.
This is the narrowest scope that works: Lumi needs the event times and meeting links to join at the right moment, which free/busy scopes don't include, and it reads only the user's own primary calendar, so it asks for read-only access to events on calendars the user owns rather than all calendars.
```

## 4. Demo video (unlisted YouTube link)

Google wants to see the whole consent flow with the app's client ID visible, and the data in use. Record
the screen in English, 2 to 4 minutes, no music needed. Use a test Google account with two or three events
in the next two days, one of them with a Google Meet link.

1. **(0:00)** Open Lumi's website home page, then scroll to the footer and open the Privacy policy, and
   scroll to "Your Google account and calendar". Say or caption: "Lumi is a desktop meeting companion. This
   is its privacy policy."
2. **(0:30)** Open Lumi on the computer (a fresh install shows the sign-in screen first; otherwise Settings >
   Account) and choose **Continue with Google**.
3. **(0:45)** The browser opens Google's sign-in. **Click into the address bar and show the whole URL**, so
   the `client_id=` part is readable, then pick the account. Google shows "Lumi wants to access your Google
   Account" with name, email and profile. Allow.
4. **(1:15)** Back in Lumi, the next screen is **Let Lumi see your upcoming meetings** (or Settings > Account >
   Upcoming meetings). Allow it. In the
   browser, again show the address bar with `client_id=` and the scope, then show Google's screen listing
   "View events on calendars you own". Allow.
5. **(1:45)** In Lumi, open Settings > Meetings > Upcoming meetings (titles and times matching the
   test calendar; open Google Calendar side by side for a moment so they can compare).
6. **(2:15)** Start the Meet event's call (or wait for it to start): Lumi asks "Hey, can I join in?". Show
   Settings > Joining with "Join meetings on my calendar" as an option. Caption: "Calendar access is
   read-only and stays on this computer."
7. **(2:45)** Sign out in Lumi and show that the calendar list is gone; optionally open
   myaccount.google.com > Security > Your connections to third-party apps to show Lumi's access removed.

Upload to YouTube as **Unlisted**, title "Lumi - Google Calendar access demo".

## 5. Audience and submitting

1. **Audience**: user type External, publishing status **In production** (Publish app). Publishing is needed
   before verification; until it's verified the unverified-app warning stays.
2. **Verification center**: Prepare for verification, check every page, paste the scope text and the video
   link, and submit. Google writes to the developer contact email, sometimes with questions. Answer in the
   same email thread. Reviews of sensitive scopes take a few days to a few weeks.
3. After approval, add the logo on the Branding page if you want it (that triggers a short brand check).

If Google asks for changes to the website or the policy, send me the email's text and I'll prepare them.
