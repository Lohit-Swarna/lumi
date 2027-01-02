# Lumi on the Chrome Web Store

Everything the store asks for, ready to paste. The upload zip and the images come from the
**extension-store** workflow: open its latest run on GitHub (Actions > extension-store) and download the
artifact **lumi-chrome-web-store**. It holds:

| File | Where it goes |
| --- | --- |
| `lumi-chrome-web-store.zip` | Package > Upload new package |
| `icon-128.png` | Store listing > Store icon (128 x 128) |
| `screenshot-1.png` … `screenshot-5.png` | Store listing > Screenshots (1280 x 800) |
| `promo-small.png` | Store listing > Small promo tile (440 x 280) |
| `promo-marquee.png` | Store listing > Marquee promo tile (1400 x 560, optional) |
| `LISTING.md` | this page |

To make them by hand: `cd apps/extension && npm ci && npm run build && npm run test:e2e && python3 scripts/store-assets.py`
(the end-to-end test takes fresh screenshots; it needs a Chromium, see `tests/e2e/launch.mjs`).

## Order of steps (the ID matters)

The store gives the extension its own ID, and the Lumi app on the computer only talks to extension IDs
it was built with. So:

1. Register as a Chrome Web Store developer (one-time USD 5 fee) at
   <https://chrome.google.com/webstore/devconsole>, with the Google account that should own Lumi's listing.
   Verify the contact email it asks for.
2. **Add new item**, upload `lumi-chrome-web-store.zip`. Don't submit yet. The item's page now shows its
   **Item ID** (32 letters).
3. In the GitHub repository: **Settings > Secrets and variables > Actions > Variables > New repository
   variable**: `LUMI_EXTENSION_IDS` = the Item ID.
4. Make the next desktop release (tag `v0.1.1` or later, see [auto-updates.md](auto-updates.md)) and
   publish it, so the app on people's computers accepts the store's copy of the extension.
5. Fill in the tabs below and **Submit for review**. Reviews usually take a few days; new items with
   `nativeMessaging` and `tabCapture` can take longer.
6. When it's live, send me the store address and I'll put it on the website's Download page
   (`CHROME_STORE_URL` in `apps/website/src/config.ts`).

## Store listing tab

**Name** (from the manifest): Lumi - meeting companion

**Summary** (from the manifest, 129 of 132 characters):
Your meeting companion for Google Meet. It asks before it joins, then takes notes, answers questions with sources and translates.

**Description:**

```
Lumi is a meeting companion that lives on your own computer. This extension brings it into your Google Meet calls.

When a call starts, Lumi asks "Hey, can I join in?" and waits for your yes. Nothing is captured until you agree and tell the others in the call.

During the call
• Live transcript in Chrome's side panel
• Ask Lumi anything, or let it spot questions people ask in the call
• Answers come with numbered sources, and you approve each one before it goes into the Meet chat
• Live translation of what people say

After the call
• A summary with decisions and action items, ready when the call ends
• Everything is saved in the Lumi app on your computer, where you can search, export or delete it

Private by design
• Lumi runs on your computer. The extension sends the meeting audio only to the Lumi app on this computer (or to a Lumi server your IT team runs, if you set one up)
• No analytics and no ads. Nothing is sold or shared
• A small sign on the Meet page shows when Lumi is transcribing, with a Stop button
• Lumi keeps the words, not the audio

You need the free Lumi app for Windows, Mac or Linux: https://lohit-swarna.github.io/lumi/download/
The extension connects to it by itself.

Lumi is free and open source (Apache-2.0): https://github.com/Lohit-Swarna/lumi
Please follow your organization's rules and local law on recording and transcribing meetings.
```

**Category:** Productivity (Workflow & Planning if offered) · **Language:** English

**Official URL:** none (needs a Search Console verified site) · **Homepage URL:**
`https://lohit-swarna.github.io/lumi/` · **Support URL:** `https://github.com/Lohit-Swarna/lumi/issues`

## Privacy tab

**Single purpose:**

```
Lumi helps you during your own Google Meet calls: with your permission it transcribes the call, answers questions with sources, translates, and writes a summary, using the Lumi app on your own computer.
```

**Permission justifications:**

| Permission | Justification to paste |
| --- | --- |
| `tabCapture` | Captures the audio of the Google Meet tab, only after the user clicks Start (or Join) and confirms the other participants were told, so the Lumi app on their computer can transcribe the call. |
| `offscreen` | The captured tab audio is processed in an offscreen document (AudioWorklet), because a Manifest V3 service worker cannot play or process audio. It also plays the call back to the user, since capturing a tab mutes it. |
| `activeTab` | Chrome allows tab capture only on the tab where the user invoked the extension; activeTab gives that one-time access when the user clicks Lumi's toolbar button. It is also used for "Describe the screen", which takes a picture of the meeting tab when the user asks. |
| `scripting` | Adds Lumi's content script to a Meet tab that was already open when the extension was installed, and registers the optional "Speak into the call" helper only while the user has turned that setting on. |
| `sidePanel` | Shows the live transcript, answers, translations and the summary in Chrome's side panel next to the call. |
| `storage` | Keeps the user's settings and the pairing with the Lumi app on this computer in chrome.storage.local, and the current session's feed in chrome.storage.session. Nothing is synced. |
| `nativeMessaging` | Pairs with the Lumi desktop app on the same computer (native host ai.lumi.desktop) to get its local address and a key. This is how the extension finds Lumi without the user typing anything. |
| Host `https://meet.google.com/*` | The content script detects when a call starts and ends, shows the "Lumi is transcribing" sign with a Stop button, reads participant names and chat messages for the transcript, and posts approved answers into the Meet chat. |
| Host `http://localhost/*`, `http://127.0.0.1/*` | Sends the meeting audio to, and receives transcripts and answers from, the Lumi app running on the same computer. |
| Optional host `<all_urls>` | Only for organizations that run their own Lumi server: when the user enters that server's address in settings, Chrome asks them to allow that one address. It is never requested otherwise. |

**Remote code:** No, I am not using remote code. (Everything runs from the package; the smoke test checks
there is no remote script, `eval` or `new Function`.)

**Data usage** (tick these; the extension handles them only to provide its features):

- **Personal communications**: the audio, transcript and chat messages of calls the user chose to transcribe.
- **Website content**: participant names and chat text read from the Meet page, and a picture of the
  meeting tab when the user asks Lumi to describe the screen.
- Leave every other type unticked (no health, financial, authentication, location, web history or
  activity data is handled).

The data goes only to the Lumi app on the same computer, or to a Lumi server the user's own organization
runs if they entered one. The developer never receives it.

Then tick the three statements (not sold to third parties; not used for purposes unrelated to the single
purpose; not used for creditworthiness or lending). Those are your statements to make, so read them first.

**Privacy policy URL:** `https://lohit-swarna.github.io/lumi/privacy/` (its "Chrome extension" section
covers the above).

## Distribution tab

Public, all regions. Free.

## Test instructions (Submit for review > Test instructions)

```
The extension works together with the free Lumi desktop app, which it reaches through native messaging.
1. Install Lumi for Windows, Mac or Linux from https://lohit-swarna.github.io/lumi/download/ and open it once. It downloads its speech model on first start (a few minutes).
2. Install the extension and pin it. The popup shows "Connected to Lumi".
3. Start or join any Google Meet call (meet.google.com/new works with one person).
4. Lumi asks "Hey, can I join in?". Tick "I have told participants this meeting is transcribed" and press Join.
5. Speak: the live transcript appears in the side panel. Ask a question in the side panel's "Ask Lumi anything" box.
6. Press Stop: the summary appears in the side panel.
Without the desktop app the popup shows "Open Lumi on this computer" with a Get Lumi button; nothing is captured.
No account or login is needed.
```
