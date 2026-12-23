# Microsoft Teams - assessment and implementation

**Status: browser-automation driver implemented and tested only against the bundled Teams-style test room.
No supported (Graph) bot is implemented.**

## Options investigated
| Method | What it allows | Requirements | Self-hostable? | Status here |
|---|---|---|---|---|
| **Graph Cloud Communications calling bot** with **application-hosted media** | A real bot participant that receives and sends raw audio/video | Azure AD (Entra) app registration, Bot Framework registration, **tenant admin consent** for `Calls.AccessMedia.All`, `Calls.JoinGroupCall.All` etc., a **Windows Server** host with the .NET Real-time Media Platform SDK, public HTTPS signalling endpoint | Partly (Azure registrations are cloud-side; media host can be yours) | Not implemented: needs a Microsoft tenant, admin consent and Windows hosting we can't test |
| **Service-hosted media** bots (IVR-style) | Play prompts, record, DTMF | Same registrations | Partly | Not suitable for live transcription |
| **Teams meeting apps / tabs / message extensions** | UI inside Teams, meeting chat messages via Bot Framework | App registration, admin or user install | Partly | Not implemented |
| **Graph transcripts API** (`onlineMeeting/transcripts`) | Transcript after the meeting | `OnlineMeetingTranscript.Read.All`, admin consent, transcription enabled | Partly | Not implemented |
| **Browser automation** of the Teams web client as a guest | Join as an anonymous guest, hear audio, chat if allowed | Organizer's tenant must allow anonymous join; lobby admission | Yes | **Implemented** (`services/api/app/meetings/teams.py`) |

## What needs enterprise permissions
- Any Graph-based bot or transcript access needs a Microsoft 365 tenant and **admin consent**.
- Anonymous join can be disabled tenant-wide or per meeting; guest chat can be disabled.
- Ordinary users without admin rights can only use the browser-automation route, and only in meetings
  that allow anonymous guests.

## Limitations (not claimed as working)
- Real Teams meetings were never joined from this build environment.
- The web client changes often; selectors live in `teams.py` with fallbacks.
- Spoken lines are labelled "Participant".
- There is no Teams version of the Chrome extension yet.
