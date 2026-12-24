# Official platform routes for a meeting participant, and why Lumi joins through the browser

Lumi's default is to join Google Meet, Microsoft Teams and Zoom **through the web client, from the user's
own computer**, as a visible guest named "Lumi" that the host admits (`google-meet-bot.md`, `teams.md`,
`zoom.md`). Each platform also has an official developer route. This page says what each needs, what it
gives, and what switching would take. Facts were checked on 2026-12-24 against the linked pages; where a
page did not say something, this page says so instead of guessing.

## Summary

| | Google Meet | Microsoft Teams | Zoom |
|---|---|---|---|
| Official real-time route | Meet Media API (Developer Preview; see deprecation note) | Graph communications calling bot with application-hosted media | Meeting SDK (or Realtime Media Streams) |
| Can it **speak** into the call? | No (receive-only) | Yes | Yes (SDK) |
| Who must set it up | A Google Cloud project, restricted OAuth scopes with verification | An Azure bot registration and **tenant admin consent** in every organisation whose meetings it joins | A Zoom app that Zoom reviews; OBF/ZAK tokens tied to a Zoom user |
| Runs on the user's computer? | Client is the user's app; needs a consenting user in the meeting | No: Windows Server in Azure, public IP per instance | SDK yes; external meetings need the user's Zoom authorisation and presence |
| Works in meetings of other organisations | Only with consent from someone of the owning organisation in the call | Only in tenants that consented | Only with an OBF token from a user who is in the meeting |

Lumi is a local-first, single-user app: no cloud servers of ours, no per-tenant admin work, no platform
app review. The browser route works with any link the user can open as a guest, keeps every byte on the
user's computer, and respects the same admission every human guest goes through. Its cost is fragility
(web UIs change; see the self-check and `platform_changed`) and possible conflict with a platform's terms
or an admin's policy.

## Google Meet

**Meet REST API** (GA since 2024-02-15 for v2): conference records, participants and participant
sessions, recordings and transcripts *after* the meeting, spaces (meeting rooms) and their configuration;
since 2025-02-07 all participants can query conference records and artifacts. It has no live audio and no
way to speak. Source: [Meet REST API release notes](https://developers.google.com/workspace/meet/release-notes?hl=en).

**Meet Media API**: real-time audio and video streams plus participant metadata over WebRTC, for apps
acting on behalf of a user.
- OAuth scopes (restricted, need Google's verification; storing/transmitting restricted data needs a
  security assessment): `https://www.googleapis.com/auth/meetings.conference.media.readonly` (or
  `.media.audio.readonly` / `.media.video.readonly`), plus `https://www.googleapis.com/auth/meetings.space.read`
  (sensitive). Source: [Get started](https://developers.google.com/workspace/meet/media-api/guides/get-started).
- Consent: in Workspace meetings someone from the owning organisation (usually the organiser) must be in
  the call to consent; in consumer meetings the initiator must be present. Connections are refused for
  encrypted or watermarked meetings or when underage accounts are present; the host or anyone in the call
  can stop it. Client requirements: libwebrtc no older than 12 months, AV1/VP9/VP8, ≥ 4 Mbps. Source:
  [Media API overview](https://developers.google.com/meet/media-api/guides/overview).
- Status: launched in the Developer Preview Program on 2025-02-24. The release notes (copy retrieved
  2026-12-20) say it was **deprecated on 2026-10-28 with endpoints turned off on 2027-01-15**; the overview
  page does not show that notice, so re-check before planning anything on it. Source:
  [release notes](https://developers.google.com/workspace/meet/release-notes?hl=en),
  [Developer Preview Program](https://developers.google.com/workspace/preview).
- It is receive-only: an app cannot talk or post in the call through it.

**Switching would take:** a Google Cloud project with the Meet REST API, OAuth verification for restricted
scopes (and a security assessment), a consenting organiser in every call, and a WebRTC client meeting the
codec rules, and it would still need the browser route (or the user's own tab via the extension) for
speaking and chat. Given the deprecation notice, the browser route stays the default.

## Microsoft Teams

**Graph communications calling bot with application-hosted media** (the only route that receives and sends
raw audio/video as a real participant):
- Registration: create an Azure Bot (Bot Framework), add the Teams channel, enable calling with an HTTPS
  calling webhook, set `supportsCalling`/`supportsVideo` in the Teams app manifest. Source:
  [Register a calling bot](https://learn.microsoft.com/microsoftteams/platform/bots/calls-and-meetings/registering-calling-bot).
- Application permissions, **each needs tenant admin consent** (repeated whenever permissions change):
  `Calls.JoinGroupCall.All` (join as a directory identity) or `Calls.JoinGroupCallasGuest.All` (join as a
  guest), `Calls.AccessMedia.All` (media streams), `Calls.Initiate.All`, `Calls.InitiateGroupCall.All`,
  `OnlineMeetings.Read.All`. Media from the Media Access API may not be recorded or persisted unless the bot
  calls `updateRecordingStatus` first. Same source.
- Hosting: production bots must run on **Windows Server in Azure** (Cloud Service, VMSS/Service Fabric, IaaS
  VM or AKS; not an Azure web app), written in **C#/.NET** with the
  `Microsoft.Graph.Communications.Calls.Media` library (no older than ~3 months), each instance reachable on
  its own public IP and port, at least 2 cores (Dv2) and roughly 1-2 video sessions per core. Source:
  [Requirements for application-hosted media bots](https://learn.microsoft.com/microsoftteams/platform/bots/calls-and-meetings/requirements-considerations-application-hosted-media-bots).

**Switching would take:** an Azure subscription and a hosted Windows/.NET media service (not on the user's
computer), a bot registration, and an admin of **every** tenant whose meetings Lumi joins granting the
permissions above. That contradicts "runs on your computer, no admin needed", so it fits only an
enterprise "team server" deployment. The browser route works wherever the organiser allows anonymous
guests; when a tenant blocks them Lumi reports `auth_required` and listens on the user's computer.

## Zoom

**Meeting SDK**: embed Zoom meetings in an app, join as a participant, send and receive audio/video.
- App: a "general app" in the Zoom App Marketplace with the Meeting SDK feature enabled; its client ID and
  secret are used to make the Meeting SDK JWT. To join meetings **outside the developer's account the app
  must be reviewed by Zoom** and authenticate with a ZAK or OBF token. Source:
  [Get credentials](https://developers.zoom.us/docs/meeting-sdk/get-credentials/).
- **OBF tokens, enforced since 2026-03-02** (moved from 2026-02-23): a Meeting SDK app joining meetings
  hosted by external accounts must pass an On Behalf Of token (JWT + OBF). An OBF token represents the app
  acting for a Zoom user; it is single-use and short-lived, requested with
  `GET https://api.zoom.us/v2/users/me/token?type=onbehalf&meeting_id=…` using the user's OAuth token with
  the `user:read:token` scope, and the app can only join once that **user is already in the meeting**
  (SDK 6.6.10 reports `MEETING_FAIL_AUTHORIZED_USER_NOT_INMEETING`). Minimum SDK 5.17.5. Joining as the
  user needs JWT + ZAK. Sources: [OBF FAQ](https://developers.zoom.us/docs/meeting-sdk/obf-faq/),
  [Transition to OBF tokens](https://developers.zoom.us/blog/transition-to-obf-token-meetingsdk-apps/).
- **Realtime Media Streams (RTMS)** is Zoom's recommended alternative for note-taking: live audio, video and
  transcript streams delivered to an app that joins alongside its users. Same sources.

**Switching would take:** a reviewed Zoom app, a backend that runs the OAuth flow and stores/refreshes each
user's Zoom tokens (so the user must have a Zoom account and be in the meeting), and the native or Web
Meeting SDK in the app. The browser route (Zoom web client as a guest) is not the Meeting SDK and needs no
Zoom app or token, but depends on the host allowing browser joins and guests; "authorized attendees only"
meetings give `auth_required`.

## What would change in Lumi to switch a platform
The session only sees `MeetingBot` (`services/api/app/meetings/base.py`): `start()`, `speak()`,
`send_chat()`, `leave()`, `screenshot_shared_screen()` and the callbacks `on_audio`, `on_chat`,
`on_status`, `on_speaker`, `on_participants`, `on_event`, with the v4 join outcomes. An official-route
driver would implement that interface (e.g. a Teams driver talking to a hosted media bot, a Zoom driver
wrapping the Meeting SDK with the user's OBF token) and be registered in `meetings/__init__.py:PLATFORMS`;
nothing else in the engine changes.
