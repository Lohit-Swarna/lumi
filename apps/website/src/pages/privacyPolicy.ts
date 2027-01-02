/**
 * The written privacy policy: the part of the Privacy page that Google's app review, the Chrome Web Store and
 * careful readers go by. privacy/index.html carries the same text as plain HTML (for readers and checkers that
 * don't run the page's script); src/site.test.tsx checks that the two stay the same.
 *
 * When this changes, change LAST_UPDATED too, and tell people who signed in (Google asks for that when the use
 * of Google data changes).
 */
export const LAST_UPDATED = "2 January 2027";

export const GOOGLE_POLICY_URL = "https://developers.google.com/terms/api-services-user-data-policy";
export const GOOGLE_PERMISSIONS_URL = "https://myaccount.google.com/connections";

export type PolicySection = { id: string; title: string; paragraphs: string[] };

export const POLICY: PolicySection[] = [
  {
    id: "who",
    title: "Who we are",
    paragraphs: [
      "Lumi is a free, open-source meeting companion for Windows, Mac and Linux, made by Lohit Swarna. This policy covers the Lumi app, the Lumi extension for Chrome and this website.",
    ],
  },
  {
    id: "google",
    title: "Your Google account and calendar",
    paragraphs: [
      "Signing in to Lumi with Google is optional. When you do, Lumi receives your name, email address and profile picture from Google, to show which account you are using.",
      "Connecting your calendar is a separate, optional step. If you allow it, Lumi reads the events in your main Google Calendar from one day back to two days ahead, with read-only access: each event's title, start and end time, the meeting link (from the event's video call details, location or description), and the email addresses of the organizer and guests.",
      "Lumi uses this only to show your upcoming meetings, to recognise a meeting when it starts so it can ask to join (or join, if you chose that), and to tell whether people outside your organization are in the call. It never changes, creates or deletes anything in your calendar.",
      "Your calendar events and your account details stay on your computer. Lumi reads them directly from Google and does not send them to us or to anyone else. Lumi keeps the sign-in in your computer's own password store (such as Keychain on Mac or Credential Manager on Windows) and the short-lived calendar access only in memory.",
      "Lumi doesn't sell Google data, use it for advertising, or use it to develop, improve or train AI models. Nobody else can see it, because it never leaves your computer.",
      "You can disconnect at any time: signing out in Lumi removes the account from your computer and cancels Lumi's access with Google, and you can also remove Lumi from your Google account's connections page. Meetings Lumi already saved stay on your computer until you delete them in Lumi.",
      "Lumi's use and transfer of information received from Google APIs to any other app will adhere to the Google API Services User Data Policy, including the Limited Use requirements.",
    ],
  },
  {
    id: "meetings",
    title: "Your meetings",
    paragraphs: [
      "When you let Lumi join a meeting, it listens on your computer, turns speech into text and writes notes there. It keeps the transcript and the notes on your computer and never keeps the audio. You can delete one meeting or everything in one click.",
      "When an answer needs the web, Lumi asks you first, and only the search words go out to the search service. You can switch web search off.",
    ],
  },
  {
    id: "extension",
    title: "The Chrome extension",
    paragraphs: [
      "The Lumi extension works in your own Google Meet tab, only after you press Start or Join and confirm you have told the other people in the call. It then sends the call's sound, the names of the people in the call and the chat messages to the Lumi app on your computer, or to a Lumi server run by your organization if you set one up. It can type an answer into the Meet chat when you approve it, and it takes a picture of the meeting tab only when you ask Lumi to describe the screen.",
      "The extension keeps its settings in your browser and does not sync them. It has no analytics or ads, sends nothing to us, and sells nothing.",
    ],
  },
  {
    id: "website",
    title: "This website",
    paragraphs: [
      "This website has no analytics or ads. If you sign in here with Google or GitHub, we receive your name and email address, to give you the download and, if you ask, to tell you about new versions. You can ask us to delete them at any time.",
    ],
  },
  {
    id: "contact",
    title: "Questions and changes",
    paragraphs: [
      "Ask a question or ask for your data to be deleted on Lumi's GitHub page. If this policy changes how Lumi uses your data, we will update this page and say so in Lumi before the change applies.",
    ],
  },
];
