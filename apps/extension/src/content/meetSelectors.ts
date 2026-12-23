// Every Google Meet DOM selector used by the extension lives in this one file.
// Meet's markup is obfuscated and changes without notice: each entry is a list of fallbacks tried in
// order, preferring accessible attributes (aria-label) over generated class names. The English UI labels
// are the primary cues; other UI languages fall back to the structural selectors.
// Kept in sync with services/api/app/meetings/google_meet.py (the bot driver).

export const LEAVE_BUTTON = [
  'button[aria-label="Leave call"]',
  '[role="button"][aria-label="Leave call"]',
  'button[aria-label*="Leave call" i]',
  'button[jsname="CQylAd"]',
];

export const CHAT_TOGGLE = [
  'button[aria-label="Chat with everyone"]',
  'button[aria-label*="Chat with everyone" i]',
  'button[aria-label="Open chat"]',
  'button[aria-label*="chat" i][aria-pressed="false"]',
];

export const CHAT_INPUT = [
  'textarea[aria-label="Send a message"]',
  'textarea[aria-label*="Send a message" i]',
  'textarea[placeholder*="Send a message" i]',
  '[contenteditable="true"][aria-label*="Send a message" i]',
];

export const CHAT_SEND_BUTTON = [
  'button[aria-label="Send a message"]',
  'button[aria-label*="Send a message" i]',
  'button[aria-label="Send message"]',
];

/** One chat message element. */
export const CHAT_MESSAGE = "div[data-message-id]";

/** Sender name: an attribute on the message, or the header of its message group (searched upwards). */
export const CHAT_SENDER = ["[data-sender-name]", ".poVWob", ".ZNiiKc"];
export const CHAT_SENDER_ATTR = "data-sender-name";

/** Message body inside a message element. */
export const CHAT_BODY = ["[data-message-text]", "div[jsname='dTKtvb']"];

/** Sender labels Meet uses for the local user's own messages. */
export const SELF_SENDER_NAMES = ["You", "you"];

export const PARTICIPANT_COUNT = [
  "[data-participant-count]",
  'button[aria-label*="Show everyone" i]',
  'button[aria-label*="People" i]',
];

/** Participant tiles / list rows and the name inside them. */
export const PARTICIPANT_ITEM = ["[data-participant-id]", '[role="listitem"][data-participant-id]'];
export const PARTICIPANT_NAME = ["[data-self-name]", ".zWGUib", ".notranslate", "span[jsname]"];

/** Meeting title as shown in the call (falls back to document.title). */
export const MEETING_TITLE = ["[data-meeting-title]", "div[jsname='r4nke']", ".u6vdEc"];

/** Where the recording pill is attached (always the body; Meet re-renders its own containers). */
export const PILL_HOST = "body";
