# Phone reading

Read past meetings (notes, action items, transcripts, docs, answers and search) from a phone's browser,
while notetaking stays on the computer. Off by default. Built for Android phones in Chrome, Samsung
Internet or Firefox; any phone browser with JavaScript works.

## What the person sees

1. On the computer: **Settings › Phone**, switch on **Read meetings on my phone**, press **Pair a phone**.
   A QR code appears. It works once, for five minutes.
2. On the phone: scan it with the camera. The browser opens Lumi's phone page, which pairs by itself and
   shows the meetings. The phone keeps its pairing, so a bookmark or home-screen shortcut opens the
   meetings next time.
3. **Settings › Phone** lists paired phones with when each last read something. **Remove** stops a phone at
   once; the phone then says it was removed. Switching the setting off stops the phone page entirely.

The phone and the computer have to be on the same network (home or office Wi-Fi, or a private overlay
such as Tailscale). Away from that network the page can't reach the computer; nothing is relayed through
a server.

## Why this design

Options considered:

| Option | Verdict |
|---|---|
| Read-only page served by the desktop app on the local network, paired by QR code | **Chosen.** No account, no server, nothing leaves the network, works with any phone browser. |
| End-to-end encrypted sync through the team server | Needs a team server, which most people don't run; more moving parts (sync, conflicts, storage on a server). A later step for reading away from home. On a team server the dashboard is already reachable from a phone. |
| Plain http page with a password | Anyone on the same Wi-Fi (a café, an office) could read transcripts off the air. |
| https with a self-signed certificate | Every phone shows a full-page security warning and teaches people to click through it. |

A phone browser opening `http://192.168.x.x` has no WebCrypto (it is not a "secure context"), so the page
encrypts with [@noble/ciphers](https://github.com/paulmillr/noble-ciphers) (pure JavaScript, audited,
MIT); `crypto.getRandomValues` is still available there. The engine uses `cryptography`.

## How it works

```
 Computer                                                     Phone (same Wi-Fi)
 ┌──────────────────────────────┐
 │ main API 127.0.0.1:<port>    │  ← dashboard (Settings › Phone): on/off, QR code, paired phones
 │ phone listener 0.0.0.0:8766  │  ← phone page + two sealed endpoints, read-only
 └──────────────────────────────┘
```

* **Separate listener.** The main API stays on 127.0.0.1. When phone reading is on, the engine starts a
  second, small server (`app/phone/server.py`) on the computer's network address. It serves only the phone
  page (`phone.html` from the dashboard build, with a strict Content-Security-Policy) and `POST /api/pair`
  and `POST /api/rpc`. Everything else is 404; the main API is not reachable through it.
* **Local addresses only.** Requests from anything but private, link-local, loopback or 100.64.0.0/10
  addresses get 403. Wrong keys are rate limited (10 per 5 minutes per address).
* **Pairing.** `POST /api/phone/pairings` (main API) makes a pairing id and a random 32-byte key, valid once,
  for five minutes (only the newest three stay valid). The QR code holds
  `http://<computer>:<port>/#p=<id>.<key>`. The key is in the URL **fragment**, which browsers never send
  over the network. The phone sends `{"p": id, "c": seal(key, {"name"})}`; the engine can open it only with
  that key, uses the code up, and answers with the phone's own device id and a new random 32-byte device
  key, sealed with the pairing key. The phone stores them in `localStorage` and removes the code from the
  address bar and history.
* **Reading.** Every request is `{"d": device_id, "c": seal(device_key, {op, args, ts, id})}` and every
  answer is `{"c": seal(device_key, {ok, id, data | error})}`. Operations: `list`, `meeting {id}`,
  `search {q}`. The request's `ts` must be within five minutes of the computer's clock, and the answer
  echoes the request `id`.
* **Sealing** (`app/phone/crypto.py`, `apps/dashboard/src/phone/crypto.ts`): ChaCha20-Poly1305 (RFC 8439),
  12-byte random nonce, JSON plaintext, `base64url(nonce || ciphertext || tag)`, associated data
  `lumi-phone/1|<purpose>|<id>` (purpose `pair`, `pair-reply`, `rpc` or `rpc-reply`), so a message can't be
  replayed as another kind or for another phone.
* **What a phone can read** (`app/phone/views.py`): meeting title, times, platform, participants, summary,
  notes, action items, transcript lines (with translations), ready docs and whiteboards, and answered
  questions. Not meeting links (they can carry passcodes), bot or tool settings, guest lists or
  diagnostics. Nothing can be changed from a phone.
* **State.** `<data_dir>/phone.json` (mode 0600): on/off, port, and each paired phone's id, name, key,
  paired and last-seen times. The key has to be kept so the computer can seal answers. Pairing codes live
  only in memory. Nothing about the phone feature is sent anywhere else.
* **Port.** 8766 first (`MA_PHONE_PORT`); when it is taken another free port is picked and kept, so
  bookmarks keep working. The computer's firewall may ask once whether Lumi may accept connections; the
  app says to choose Allow for private networks.
* **Only in the desktop app.** On a team server the setting explains that people open the server's own
  address instead (`MA_PHONE_ALLOW_SERVER=1` overrides this, for tests).

## Threat model

| Who | Protected? |
|---|---|
| Someone else on the Wi-Fi watching traffic | **Yes.** They see only ciphertext and sizes. The pairing key never crosses the network. |
| Someone on the Wi-Fi guessing or replaying requests | **Yes.** Without a device key nothing opens; replays only return data sealed for the real phone. |
| A lost or shared phone | **Partly.** Whoever holds the unlocked phone can read meetings while it is on the same network. Remove it in Settings › Phone. |
| Someone who sees the QR code within five minutes, before the phone scans it | **No.** The code is a one-time secret; the app says not to share it. Remove unknown phones in Settings. |
| An attacker who can change traffic on the Wi-Fi (for example ARP spoofing) | **No.** The page itself comes over http, so such an attacker could replace its script. This needs an active attack on the local network; use phone reading on networks you trust. An installable app or https with a pinned certificate would close this; a browser can't pin certificates. |
| The phone browser's own storage | The device key is in `localStorage` for the phone page's address. Meeting data is kept in memory only. |

## Limits

* The computer has to be awake with Lumi open, on the same network as the phone.
* If the computer's network address changes (a new Wi-Fi, or the router hands out another address), the
  phone page's address changes too and the phone pairs again. Reserving the computer's address in the
  router avoids this.
* Guest Wi-Fi networks often block devices from reaching each other ("client isolation").
* Read-only by design.

## Tests

* `services/api/tests/test_phone.py`: sealing (including the RFC 8439 vector), the store, single-use
  codes, the local-address guard, a real socket pair-and-read round trip, rate limiting, the taken-port
  fallback, the settings API, and that the extension token can't reach it.
* `apps/dashboard/src/test/phone.test.tsx`: the phone page opens what the engine sealed, pairing, sealed
  reads, the views, and the "removed" state.
* `tests/integration/phone-flow.mjs`: a real engine and a phone-sized Chromium: pair by the QR link, read,
  search, check that no meeting text crosses the network in the clear, remove the phone, turn it off.
