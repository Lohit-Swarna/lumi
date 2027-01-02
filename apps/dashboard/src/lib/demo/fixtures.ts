/**
 * Realistic fixture data for demo mode. Dates are generated relative to "now" so the UI always looks current.
 * Every name, company and conversation here is fictional.
 */
import type {
  Activity,
  Detection,
  Health,
  Interaction,
  Meeting,
  MeetingDetail,
  Models,
  SearchRecord,
  Segment,
  SetupStatus,
  Source,
  Summary,
} from "../types";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const iso = (t: number) => new Date(t).toISOString();

type Line = [speaker: string, text: string, extra?: { source?: "chat" | "assistant"; language?: string; translation?: string }];

export interface MeetingFixture {
  meeting: Meeting;
  lines: Line[];
  interactions: Omit<Interaction, "id" | "meeting_id" | "created_at">[];
  notes: string;
  /** Seconds between transcript lines. */
  pace: number;
}

// ------------------------------------------------------------------ sources

export const SRC = {
  hallCapacity: { title: "Riverside Hall: capacity and floor plans", url: "https://riversidehall.example/events/capacity", domain: "riversidehall.example", snippet: "The main hall seats 120 guests at tables, or holds up to 200 for a standing reception.", engine: "google" },
  hallFaq: { title: "Hosting an evening event at Riverside Hall", url: "https://riversidehall.example/faq", domain: "riversidehall.example", snippet: "Spring evenings book up first. Standing receptions need two bar points and a cloakroom.", engine: "duckduckgo" },
  hallBooking: { title: "Book Riverside Hall for your event", url: "https://riversidehall.example/book", domain: "riversidehall.example", snippet: "Book evening events at least three weeks ahead. A deposit holds your date, and a provisional hold lasts seven days.", engine: "google" },
  hallTech: { title: "Riverside Hall: sound, light and internet", url: "https://riversidehall.example/technical", domain: "riversidehall.example", snippet: "A wired connection with 100 Mbps upload is available at the stage. The guest Wi-Fi is shared and not suitable for streaming.", engine: "google" },
  eventPlanning: { title: "How much space do guests need at a standing reception?", url: "https://eventplannersguide.example/space-per-guest", domain: "eventplannersguide.example", snippet: "Allow about one square metre per guest for a standing reception, and about one and a half for a seated dinner.", engine: "brave" },
  streamGuide: { title: "Livestreaming a small event: a checklist", url: "https://eventplannersguide.example/livestream-checklist", domain: "eventplannersguide.example", snippet: "Plan for at least 10 Mbps of steady upload per stream, over a cable rather than Wi-Fi, and test it at the same time of day as the event.", engine: "bing" },
  invitations: { title: "When to send invitations for a launch event", url: "https://eventplannersguide.example/invitation-timing", domain: "eventplannersguide.example", snippet: "Send invitations three to four weeks ahead for an evening event, and a short reminder two or three days before.", engine: "google" },
  printerTurnaround: { title: "Pressworks: turnaround times", url: "https://pressworks.example/turnaround", domain: "pressworks.example", snippet: "Catalogs of up to 48 pages ship 8 working days after you approve the final proof. Allow 2 more days for delivery.", engine: "google" },
  printerProofs: { title: "Pressworks: proofs and approvals", url: "https://pressworks.example/proofs", domain: "pressworks.example", snippet: "The schedule starts when you approve the final proof. Changes after approval restart it.", engine: "duckduckgo" },
  stockTiming: { title: "Getting a product launch into stores on time", url: "https://retailnotes.example/launch-stock-timing", domain: "retailnotes.example", snippet: "Aim to have stock in the store a week before launch day, so staff can unpack, tag and build the displays.", engine: "google" },
  typeSize: { title: "Choosing type sizes for print", url: "https://printhandbook.example/type-sizes", domain: "printhandbook.example", snippet: "Printed body text is usually set between 9 and 12 point. Text over photos needs a larger size or a plain background to stay readable.", engine: "bing" },
  courierExpress: { title: "Swiftpost Express: next-day delivery", url: "https://swiftpost.example/express", domain: "swiftpost.example", snippet: "Hand parcels over before 3 pm for delivery the next working day. If we're late, we refund the postage.", engine: "google" },
  deliveryMessage: { title: "Showing delivery dates at checkout", url: "https://retailnotes.example/delivery-dates-at-checkout", domain: "retailnotes.example", snippet: "A specific date, like \"arrives Thursday\", sets clearer expectations than a range of days.", engine: "duckduckgo" },
  paris: { title: "Paris", url: "https://en.wikipedia.org/wiki/Paris", domain: "en.wikipedia.org", snippet: "Paris is the capital and largest city of France, with an estimated population of 2.1 million residents.", engine: "wikipedia" },
} satisfies Record<string, Omit<Source, "index" | "score">>;

type SrcKey = keyof typeof SRC;
export function src(keys: SrcKey[], scores: number[] = []): Source[] {
  return keys.map((k, i) => ({ ...SRC[k], index: i + 1, score: scores[i] ?? Math.max(0.42, 0.93 - i * 0.11) }));
}

// ------------------------------------------------------------------ meetings

function base(partial: Partial<Meeting> & Pick<Meeting, "id" | "title" | "platform" | "status">): Meeting {
  return {
    url: partial.platform === "teams" ? "https://teams.microsoft.com/l/meetup-join/19%3ameeting" : `https://meet.google.com/${partial.id.slice(0, 3)}-wqxz-${partial.id.slice(-3)}`,
    mode: "bot",
    bot_name: "Lumi",
    status_detail: "",
    language: "en",
    translate_to: "",
    response_policy: "auto",
    voice_replies: true,
    chat_replies: true,
    post_translations: false,
    participants: [],
    created_at: iso(Date.now()),
    started_at: null,
    ended_at: null,
    summary: null,
    ...partial,
  };
}

const LAUNCH_SUMMARY: Summary = {
  title: "Spring launch review",
  overview:
    "The launch moves from the 7th to the 14th, because the printed catalog arrives late. It stays an in-person evening at Riverside Hall with a livestream for everyone who can't come. People on the early-access list get their invites first.",
  key_points: [
    "Pressworks can't deliver the printed catalog before the 10th, so the 7th is too tight.",
    "Riverside Hall is free on the 14th and holds 200 people standing.",
    "About 400 people are on the early-access list, twice what the hall holds, so the livestream matters.",
    "Northwind wants the same product photos for its store displays.",
  ],
  decisions: [
    "The launch moves from the 7th to the 14th, because the printed catalog arrives late.",
    "It stays an in-person evening at Riverside Hall, with a livestream.",
    "People on the early-access list get their invites first.",
  ],
  action_items: [
    { owner: "Sam Okafor", task: "Book Riverside Hall for the launch evening", due: "Friday" },
    { owner: "Priya Raman", task: "Send the invites to the early-access list", due: "Jan 20" },
    { owner: "Lena Fischer", task: "Finish the catalog cover", due: "Jan 17" },
    { owner: "Diego Alvarez", task: "Confirm the product photos with Northwind", due: "Jan 24" },
  ],
  open_questions: [
    "Do we sell at the event, or only take pre-orders?",
    "Should the livestream be public, or invite-only?",
  ],
  topics: ["Launch date", "Venue", "Catalog", "Livestream", "Invites"],
};

const NORTHWIND_SUMMARY: Summary = {
  title: "Northwind onboarding call",
  overview:
    "Northwind will stock the spring collection in 12 stores. They need a display stand for each store, deliveries a week before launch and a short training for their staff. A pilot in 3 stores starts on the 3rd.",
  key_points: [
    "Northwind will carry the collection in 12 stores, starting with a pilot in 3.",
    "Each store has room for one display stand near the entrance.",
    "Store staff want a half-hour training on the fabrics and sizing before launch day.",
  ],
  decisions: ["The pilot starts in 3 stores on the 3rd.", "Stock reaches the pilot stores a week before launch."],
  action_items: [
    { owner: "Marcus Lee", task: "Send the floor plans for the 3 pilot stores", due: "Friday" },
    { owner: "Priya Raman", task: "Send the display stand design and the delivery dates", due: "Tomorrow" },
  ],
  open_questions: ["Will the Valencia store need product cards in Spanish?"],
  topics: ["Stores", "Display stands", "Deliveries", "Staff training"],
};

const CATALOG_SUMMARY: Summary = {
  title: "Catalog design review",
  overview:
    "Review of the spring catalog layout. The photos work well, but the cover needs a decision and the prices are too small to read where they sit on a photo.",
  key_points: [
    "Most people we showed it to preferred the cover with the jacket on the trail over the studio shot.",
    "Prices at 7 point are hard to read on top of the photos.",
    "Each page should have one main photo, not three.",
  ],
  decisions: ["Prices move from 7 point to 10 point, on a white band.", "The trail photo becomes the cover."],
  action_items: [
    { owner: "Lena Fischer", task: "Redo the price labels on every page", due: "Wed" },
    { owner: "Sam Okafor", task: "Print two test pages to check the prices on paper", due: "Thu" },
  ],
  open_questions: ["Should the catalog open with the story of the brand, or go straight to the jackets?"],
  topics: ["Cover", "Photos", "Readability"],
};

const HOLIDAY_SUMMARY: Summary = {
  title: "Retro: holiday orders",
  overview:
    "In December about one order in five arrived late, many after Christmas. The courier moved its daily pickup earlier without telling us, and the checkout kept promising two to three days. A later pickup and a clearer delivery-date message fix most of it.",
  key_points: [
    "Late deliveries started on December 16th and lasted until the 23rd.",
    "Swiftpost moved its pickup from 5 pm to 2 pm, so afternoon orders waited an extra day.",
    "The checkout still said delivery in two to three days.",
  ],
  decisions: ["December orders placed after 1 pm go with Swiftpost Express.", "The checkout shows an expected delivery date instead of \"two to three days\"."],
  action_items: [
    { owner: "Lena Fischer", task: "Rewrite the delivery-date message at checkout", due: "Next week" },
    { owner: "Diego Alvarez", task: "Agree a later pickup time with Swiftpost", due: "Next week" },
  ],
  open_questions: [],
  topics: ["Deliveries", "Courier", "Checkout", "Customer emails"],
};

export function buildFixtures(now = Date.now()): MeetingFixture[] {
  const live = base({
    id: "a1f3c9d2",
    title: "Weekly launch sync",
    platform: "google_meet",
    mode: "extension",
    status: "in_meeting",
    response_policy: "suggest",
    voice_replies: false,
    translate_to: "en",
    participants: ["Priya Raman", "Sam Okafor", "Lena Fischer", "Diego Alvarez"],
    created_at: iso(now - 19 * MIN),
    started_at: iso(now - 18 * MIN),
  });

  return [
    {
      meeting: live,
      pace: 74,
      notes:
        "- Venue: Riverside Hall holds 200 standing, so the guest list fits; Sam confirms the booking by Friday.\n- Catalog: Pressworks needs 8 working days after the final proof, so the proof is the real deadline.\n- Livestream: open question whether the hall's own internet is good enough.",
      lines: [
        ["Priya Raman", "Okay, let's get started. Four things today: the venue, the guest list, the catalog and the livestream."],
        ["Sam Okafor", "Riverside Hall sent the contract. They'll hold the evening of the 14th for us until Friday."],
        ["Sam Okafor", "The guest list is at about a hundred and fifty now, with the early-access people and the press."],
        ["Priya Raman", "Hey Lumi, how many people fit in Riverside Hall standing?"],
        ["Lumi", "Riverside Hall holds up to 200 people standing, or 120 seated at tables. My take: a standing evening fits the guest list with room to spare.", { source: "assistant" }],
        ["Sam Okafor", "Good, standing it is. I'll ask them for two bars and a cloakroom."],
        ["Lena Fischer", "On the catalog: the cover is nearly done, but I still need the final product photos."],
        ["Diego Alvarez", "Northwind quiere usar las mismas fotos en sus tiendas.", { language: "es", translation: "Northwind wants to use the same photos in their stores." }],
        ["Lena Fischer", "@Lumi how long does Pressworks need to print and deliver the catalog?", { source: "chat" }],
        ["Lumi", "Pressworks ships catalogs of up to 48 pages 8 working days after the final proof is approved, plus 2 days for delivery. My take: approve the proof by the end of the month.", { source: "assistant" }],
        ["Lena Fischer", "Right, so the proof is the real deadline, not the print date. I'll plan the cover around that."],
        ["Diego Alvarez", "Perfecto. Entonces les mando las fotos cuando Lena termine la portada.", { language: "es", translation: "Perfect. Then I'll send them the photos once Lena finishes the cover." }],
        ["Priya Raman", "Last thing, the livestream. Lena, you were looking into that?"],
        ["Lena Fischer", "Can we livestream from Riverside Hall on their own internet, or do we need to bring our own?"],
      ],
      interactions: [
        {
          channel: "voice",
          asked_by: "Priya Raman",
          question: "How many people fit in Riverside Hall standing?",
          answer:
            "Riverside Hall holds up to 200 people standing, or 120 seated at tables [1]. For a standing reception the hall asks for two bar points and a cloakroom [2]. Plan on about one square metre per guest [3]. My take: with about 150 on the guest list, a standing evening fits comfortably and leaves room at the back for the livestream camera.",
          status: "approved",
          sources: src(["hallCapacity", "hallFaq", "eventPlanning"], [0.94, 0.88, 0.71]),
          used_search: true,
          grounded: true,
          latency_ms: 1840,
        },
        {
          channel: "chat",
          asked_by: "Lena Fischer",
          question: "How long does Pressworks need to print and deliver the catalog?",
          answer:
            "Pressworks ships catalogs of up to 48 pages 8 working days after you approve the final proof, and delivery takes 2 more days [1]. The schedule only starts once the final proof is approved, and any change after that starts it again [2]. My take: approve the proof by the end of the month, so the boxes are at the hall well before the 14th.",
          status: "approved",
          sources: src(["printerTurnaround", "printerProofs"], [0.91, 0.86]),
          used_search: true,
          grounded: true,
          latency_ms: 2210,
        },
        {
          channel: "voice",
          asked_by: "Lena Fischer",
          question: "Can we livestream from Riverside Hall on their own internet?",
          answer:
            "Yes, if you use the wired connection at the stage: it has 100 Mbps upload, while the guest Wi-Fi is shared and not meant for streaming [1]. One stream needs about 10 Mbps of steady upload, over a cable rather than Wi-Fi [2]. My take: do a test run at the hall in the evening, when the room is busiest, and keep a phone hotspot as a backup.",
          status: "suggested",
          sources: src(["hallTech", "streamGuide"], [0.95, 0.83]),
          used_search: true,
          grounded: true,
          latency_ms: 1630,
        },
      ],
    },
    {
      meeting: base({
        id: "b7e21f04",
        title: "Spring launch review",
        platform: "google_meet",
        status: "ended",
        participants: ["Priya Raman", "Sam Okafor", "Lena Fischer", "Diego Alvarez"],
        created_at: iso(now - 1 * DAY - 2 * HOUR),
        started_at: iso(now - 1 * DAY - 2 * HOUR),
        ended_at: iso(now - 1 * DAY - 2 * HOUR + 47 * MIN),
        summary: LAUNCH_SUMMARY,
      }),
      pace: 41,
      notes: "",
      lines: [
        ["Priya Raman", "Welcome everyone. The goal today is to lock the launch plan so we can send invites next week."],
        ["Priya Raman", "I'd like to start with the date, since everything else hangs on it."],
        ["Lena Fischer", "The catalog is the problem. Pressworks can't deliver the printed copies before the 10th."],
        ["Lena Fischer", "If we launch on the 7th, we'd be handing out an empty table instead of a catalog."],
        ["Sam Okafor", "Could we launch without it and mail the catalog to people afterwards?"],
        ["Lena Fischer", "We could, but the catalog is half the reason people come. I'd rather move the date."],
        ["Diego Alvarez", "From the store side, Northwind is fine with either date, as long as they know by the end of the month."],
        ["Priya Raman", "Then let's look at the 14th. Sam, is the hall free that evening?"],
        ["Sam Okafor", "Hey Lumi, how much notice does Riverside Hall need to book an evening?"],
        ["Lumi", "Riverside Hall asks for at least three weeks' notice for evening events, and a provisional hold lasts seven days. My take: ask for a hold on the 14th today.", { source: "assistant" }],
        ["Sam Okafor", "That works. They told me the 14th is still open, so I'll ask for a hold today."],
        ["Priya Raman", "Next, the format. Do we keep it in person, or go fully online?"],
        ["Lena Fischer", "In person. People want to feel the fabrics and try the jackets on."],
        ["Diego Alvarez", "But the hall fits two hundred standing, and the early-access list alone is about four hundred."],
        ["Sam Okafor", "That's where the livestream comes in. One camera at the back, and Priya hosts from the stage."],
        ["Priya Raman", "Good. In person at Riverside Hall, with a livestream for everyone else."],
        ["Priya Raman", "Third item, invites. Who hears about it first?"],
        ["Diego Alvarez", "The early-access list. They signed up months ago, so they should hear before anyone else."],
        ["Sam Okafor", "We send theirs first, then open it up to everyone a week later."],
        ["Lena Fischer", "The invite uses the catalog cover, so I need the cover done before the invites go out."],
        ["Priya Raman", "Then the cover is due on the 17th and the early-access invites go out by the 20th."],
        ["Priya Raman", "And the product photos. Where are we?"],
        ["Diego Alvarez", "Northwind wants the same photos for their store displays. I'll confirm the final set with them."],
        ["Priya Raman", "Let's make the 24th the deadline for that, so their displays are ready in time."],
        ["Priya Raman", "Okay, decisions. The launch moves from the 7th to the 14th, because the catalog arrives late."],
        ["Priya Raman", "It stays an in-person evening at Riverside Hall with a livestream, and the early-access list gets invites first."],
        ["Diego Alvarez", "One open question: do we sell at the event, or only take pre-orders?"],
        ["Priya Raman", "Let's take that offline. Thanks everyone, I'll send the notes."],
      ],
      interactions: [
        {
          channel: "voice",
          asked_by: "Sam Okafor",
          question: "How much notice does Riverside Hall need to book an evening?",
          answer:
            "Riverside Hall asks for evening events to be booked at least three weeks ahead, and a deposit holds the date [1]. A provisional hold lasts seven days [1], and spring evenings book up first [2]. My take: ask for a provisional hold on the 14th today and sign the contract by Friday, so the date doesn't slip.",
          status: "answered",
          sources: src(["hallBooking", "hallFaq"], [0.92, 0.74]),
          used_search: true,
          grounded: true,
          latency_ms: 2380,
        },
      ],
    },
    {
      meeting: base({
        id: "c42d8e17",
        title: "Northwind onboarding call",
        platform: "teams",
        mode: "extension",
        status: "ended",
        response_policy: "suggest",
        participants: ["Priya Raman", "Marcus Lee", "Hanna Berg"],
        created_at: iso(now - 2 * DAY - 5 * HOUR),
        started_at: iso(now - 2 * DAY - 5 * HOUR),
        ended_at: iso(now - 2 * DAY - 5 * HOUR + 32 * MIN),
        summary: NORTHWIND_SUMMARY,
      }),
      pace: 70,
      notes: "",
      lines: [
        ["Priya Raman", "Thanks for making time. Can you walk us through how the stores will show the collection?"],
        ["Marcus Lee", "We'll carry it in twelve stores. Each one has room for a stand near the entrance."],
        ["Priya Raman", "Great. We'd like to start with three of them as a pilot, then roll out to the rest."],
        ["Hanna Berg", "Our staff will need a short training on the fabrics and sizing. Can you do that?"],
        ["Priya Raman", "Yes, Lena can run a half-hour session for each pilot store before launch day."],
        ["Marcus Lee", "@Lumi how far ahead should stores get new stock before a launch?", { source: "chat" }],
        ["Lumi", "Most stores want new stock about a week before a launch, so staff can unpack and set up the displays. My take: aim for a week before the 14th.", { source: "assistant" }],
        ["Hanna Berg", "A week works for us. Let's start the pilot on the 3rd."],
      ],
      interactions: [
        {
          channel: "chat",
          asked_by: "Marcus Lee",
          question: "How far ahead should stores get new stock before a launch?",
          answer:
            "Most stores want new stock about a week before launch day, so staff have time to unpack, tag and build the displays [1]. With less time than that, displays often get finished on the morning of the launch [1]. My take: deliver to the pilot stores a week before the 14th, and send the display stands a few days earlier.",
          status: "approved",
          sources: src(["stockTiming"], [0.89]),
          used_search: true,
          grounded: true,
          latency_ms: 2950,
        },
      ],
    },
    {
      meeting: base({
        id: "d93a0b55",
        title: "Catalog design review",
        platform: "google_meet",
        mode: "extension",
        status: "ended",
        translate_to: "de",
        participants: ["Lena Fischer", "Sam Okafor", "Jonas Weber"],
        created_at: iso(now - 3 * DAY - 1 * HOUR),
        started_at: iso(now - 3 * DAY - 1 * HOUR),
        ended_at: iso(now - 3 * DAY - 1 * HOUR + 28 * MIN),
        summary: CATALOG_SUMMARY,
      }),
      pace: 80,
      notes: "",
      lines: [
        ["Lena Fischer", "Let's look at the two cover options side by side.", { translation: "Schauen wir uns die beiden Cover-Varianten nebeneinander an." }],
        ["Jonas Weber", "People struggled with the prices. They're tiny where they sit on the photos.", { translation: "Die Leute hatten Mühe mit den Preisen. Auf den Fotos sind sie winzig." }],
        ["Sam Okafor", "Hey Lumi, what's the smallest font size that's still easy to read in print?"],
        ["Lumi", "Printed body text is usually set between 9 and 12 point, and 10 point is comfortable for most readers.", { source: "assistant" }],
        ["Lena Fischer", "Then our prices at seven point are too small. Let's go to ten and put them on a white band.", { translation: "Dann sind unsere Preise mit sieben Punkt zu klein. Wir gehen auf zehn und setzen sie auf einen weißen Streifen." }],
      ],
      interactions: [
        {
          channel: "voice",
          asked_by: "Sam Okafor",
          question: "What's the smallest font size that's still easy to read in print?",
          answer:
            "Printed body text is usually set between 9 and 12 point, and 10 point is comfortable for most readers [1]. Text on top of a photo is harder to read, so it needs a larger size or a plain background behind it [1]. My take: set the prices at 10 point on a white band, and keep 7 point for the photo credits only.",
          status: "answered",
          sources: src(["typeSize"], [0.96]),
          used_search: true,
          grounded: true,
          latency_ms: 1490,
        },
      ],
    },
    {
      meeting: base({
        id: "e1b6c720",
        title: "Retro: holiday orders",
        platform: "google_meet",
        status: "ended",
        participants: ["Lena Fischer", "Diego Alvarez", "Priya Raman"],
        created_at: iso(now - 4 * DAY - 3 * HOUR),
        started_at: iso(now - 4 * DAY - 3 * HOUR),
        ended_at: iso(now - 4 * DAY - 3 * HOUR + 36 * MIN),
        summary: HOLIDAY_SUMMARY,
      }),
      pace: 90,
      notes: "",
      lines: [
        ["Diego Alvarez", "Timeline first: the late deliveries started on December 16th, right after Swiftpost moved its pickup."],
        ["Lena Fischer", "About one order in five arrived late, and most of those customers wrote to us."],
        ["Priya Raman", "Hey Lumi, what does Swiftpost Express promise?"],
        ["Lumi", "Swiftpost Express delivers the next working day for parcels handed over before 3 pm.", { source: "assistant" }],
        ["Diego Alvarez", "And the checkout said two to three days all through December, which wasn't true anymore."],
      ],
      interactions: [
        {
          channel: "voice",
          asked_by: "Priya Raman",
          question: "What does Swiftpost Express promise?",
          answer:
            "Swiftpost Express delivers the next working day for parcels handed over before 3 pm [1]. If a parcel arrives late, Swiftpost refunds the postage [1].",
          status: "answered",
          sources: src(["courierExpress", "deliveryMessage"], [0.93, 0.41]),
          used_search: true,
          grounded: true,
          latency_ms: 2760,
        },
      ],
    },
    {
      meeting: base({
        id: "f5c8a391",
        title: "Test room",
        platform: "mock_meet",
        url: "http://localhost:8000/mock/meet/5c8a",
        status: "ended",
        participants: ["Alex"],
        created_at: iso(now - 5 * DAY - 2 * HOUR),
        started_at: iso(now - 5 * DAY - 2 * HOUR),
        ended_at: iso(now - 5 * DAY - 2 * HOUR + 6 * MIN),
      }),
      pace: 30,
      notes: "",
      lines: [
        ["Alex", "Hey Lumi, what is the capital of France?"],
        ["Lumi", "Paris is the capital of France.", { source: "assistant" }],
      ],
      interactions: [
        {
          channel: "voice",
          asked_by: "Alex",
          question: "What is the capital of France?",
          answer: "Paris is the capital and largest city of France [1].",
          status: "answered",
          sources: src(["paris"], [0.97]),
          used_search: true,
          grounded: true,
          latency_ms: 1210,
        },
      ],
    },
    {
      meeting: base({
        id: "0a7d4e62",
        title: "Photo shoot planning",
        platform: "teams",
        status: "failed",
        status_detail: "Not admitted from the lobby within 5 minutes",
        created_at: iso(now - 5 * DAY - 6 * HOUR),
        started_at: null,
      }),
      pace: 30,
      notes: "",
      lines: [],
      interactions: [],
    },
    {
      meeting: base({
        id: "9b3e5f18",
        title: "Stock questions with Aiko",
        platform: "google_meet",
        status: "ended",
        participants: ["Sam Okafor", "Aiko Tanaka"],
        created_at: iso(now - 6 * DAY - 4 * HOUR),
        started_at: iso(now - 6 * DAY - 4 * HOUR),
        ended_at: iso(now - 6 * DAY - 4 * HOUR + 24 * MIN),
      }),
      pace: 60,
      notes: "",
      lines: [
        ["Aiko Tanaka", "Can stores swap rain shell sizes after the launch, or only before?"],
        ["Sam Okafor", "Before is easier, but stores can swap sizes for two weeks after the launch."],
      ],
      interactions: [],
    },
  ];
}

export function buildDetail(f: MeetingFixture): MeetingDetail {
  const m = f.meeting;
  const start = new Date(m.started_at ?? m.created_at).getTime();
  let n = 0;
  const segments: Segment[] = f.lines.map(([speaker, text, extra], i) => {
    const offset = i * f.pace + (i % 3) * 2;
    n++;
    return {
      id: idFor(m.id) * 1000 + n,
      meeting_id: m.id,
      created_at: iso(start + offset * 1000),
      offset_s: offset,
      duration_s: Math.min(12, 2 + text.length / 16),
      speaker,
      source: extra?.source ?? "audio",
      text,
      language: extra?.language ?? (m.language || "en"),
      translation: extra?.translation ?? "",
    };
  });
  const interactions: Interaction[] = f.interactions.map((it, i) => {
    const seg = segments.find((s) => s.text.toLowerCase().includes(it.question.slice(0, 18).toLowerCase()));
    const at = seg ? new Date(seg.created_at).getTime() + 2000 : start + (i + 1) * 60_000;
    return { ...it, id: idFor(m.id) * 100 + i + 1, meeting_id: m.id, created_at: iso(at) };
  });
  return { meeting: m, segments, interactions, notes: f.notes, live: m.status === "in_meeting", diagnostics: null };
}

function idFor(id: string): number {
  return (parseInt(id.slice(0, 4), 16) % 900) + 100;
}

// ------------------------------------------------------------------ searches, activity, stats

export function buildSearches(details: MeetingDetail[]): SearchRecord[] {
  const out: SearchRecord[] = [];
  let id = 5000;
  for (const d of details)
    for (const it of d.interactions) {
      if (!it.used_search) continue;
      out.push({
        id: id++,
        meeting_id: d.meeting.id,
        created_at: new Date(new Date(it.created_at).getTime() - 1500).toISOString(),
        query: it.question.replace(/\?$/, ""),
        cached: id % 3 === 0,
        latency_ms: id % 3 === 0 ? 14 + (id % 7) : 620 + ((id * 137) % 900),
        results: [
          ...it.sources,
          { index: it.sources.length + 1, title: "Forum thread", url: `https://forum.example/t/${38000000 + id}`, domain: "forum.example", snippet: "People sharing what worked for them, with a few warnings.", score: 0.33, engine: "duckduckgo" },
        ],
      });
    }
  const now = Date.now();
  const extra: [string, number, boolean][] = [
    ["riverside hall parking", 2 * 3600, false],
    ["recycled paper for printed catalogs", 26 * 3600, true],
    ["how to write a press invite", 50 * 3600, false],
    ["outdoor gear trade fair dates", 74 * 3600, false],
  ];
  for (const [q, ago, cached] of extra)
    out.push({
      id: id++,
      meeting_id: null,
      created_at: iso(now - ago * 1000),
      query: q,
      cached,
      latency_ms: cached ? 11 : 840,
      results: [
        { index: 1, title: `${q}: a guide`, url: `https://guides.example/${q.replace(/\s+/g, "-")}`, domain: "guides.example", snippet: "A short guide with the main facts.", score: 0.81, engine: "google" },
        { index: 2, title: `${q}: forum thread`, url: `https://forum.example/t/${77000000 + id}`, domain: "forum.example", snippet: "A discussion with first-hand tips.", score: 0.64, engine: "bing" },
      ],
    });
  return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export interface PipelineStep {
  agent: string;
  action: string;
  detail: string;
  duration_ms: number;
  status?: Activity["status"];
}

export function pipeline(question: string, asker: string, opts: { voice?: boolean; cached?: boolean; sources?: number } = {}): PipelineStep[] {
  const n = opts.sources ?? 3;
  return [
    { agent: "listening", action: "Speech detected", detail: `${asker} · 3.4 s of audio`, duration_ms: 3400 },
    { agent: "transcription", action: "Transcribed segment", detail: `whisper small · ${question.split(" ").length} words`, duration_ms: 412 },
    { agent: "intent", action: "Question for the assistant", detail: `"${question}"`, duration_ms: 38 },
    { agent: "coordinator", action: "Routed to research", detail: "needs fresh facts · policy suggest", duration_ms: 4 },
    { agent: "context", action: "Retrieved meeting context", detail: "last 12 lines + 3 memory chunks", duration_ms: 61 },
    opts.cached
      ? { agent: "research", action: "Search cache hit", detail: `${n + 2} results`, duration_ms: 12 }
      : { agent: "research", action: "Web search", detail: `SearXNG · ${n + 3} results, read ${n} pages`, duration_ms: 1180 },
    { agent: "answer", action: "Drafted answer", detail: `qwen3:4b · ${n} citations · grounded`, duration_ms: 1340 },
    opts.voice
      ? { agent: "voice", action: "Synthesised reply", detail: "piper en_US-ljspeech-medium · 6.2 s audio", duration_ms: 380 }
      : { agent: "voice", action: "Voice reply skipped", detail: "voice replies are off for this meeting", duration_ms: 0, status: "skipped" },
    { agent: "memory", action: "Stored interaction", detail: "2 chunks embedded with nomic-embed-text", duration_ms: 95 },
  ];
}

export function buildActivity(details: MeetingDetail[]): Activity[] {
  const out: Activity[] = [];
  let id = 90000;
  for (const d of details) {
    for (const it of d.interactions) {
      const steps = pipeline(it.question, it.asked_by, { voice: d.meeting.voice_replies, cached: it.latency_ms < 1500, sources: it.sources.length });
      let t = new Date(it.created_at).getTime() - steps.reduce((a, s) => a + s.duration_ms, 0);
      for (const s of steps) {
        t += s.duration_ms;
        out.push({ id: id++, meeting_id: d.meeting.id, created_at: iso(t), status: s.status ?? "ok", ...s });
      }
    }
    for (const s of d.segments.filter((x) => x.translation).slice(0, 4))
      out.push({ id: id++, meeting_id: d.meeting.id, created_at: iso(new Date(s.created_at).getTime() + 700), agent: "translation", action: `Translated ${s.language || "line"} → ${d.meeting.translate_to || "en"}`, detail: s.text.slice(0, 64), duration_ms: 290, status: "ok" });
    if (d.meeting.summary && d.meeting.ended_at)
      out.push({ id: id++, meeting_id: d.meeting.id, created_at: d.meeting.ended_at, agent: "summary", action: "Wrote minutes", detail: `${d.meeting.summary.action_items.length} action items, ${d.meeting.summary.decisions.length} decisions`, duration_ms: 6420, status: "ok" });
  }
  const retro = details.find((d) => d.meeting.id === "e1b6c720");
  if (retro)
    out.push({ id: id++, meeting_id: retro.meeting.id, created_at: iso(new Date(retro.meeting.started_at!).getTime() + 4 * 60000), agent: "research", action: "Search engine timed out", detail: "One search engine took longer than 4 s; answered from 2 others", duration_ms: 4000, status: "error" });
  return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function lastSevenDays(details: MeetingDetail[]) {
  const days: { date: string; meetings: number; questions: number }[] = [];
  const pad = [[3, 9], [5, 14], [2, 6], [6, 21], [4, 12], [1, 3], [3, 11]];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * DAY);
    const date = d.toISOString().slice(0, 10);
    const own = details.filter((x) => x.meeting.created_at.slice(0, 10) === date);
    days.push({
      date,
      meetings: pad[6 - i][0] + own.length,
      questions: pad[6 - i][1] + own.reduce((a, x) => a + x.interactions.length, 0),
    });
  }
  return days;
}

// ------------------------------------------------------------------ settings, models, health

export { DEFAULT_SETTINGS } from "../defaults";

export function buildModels(): Models {
  const d = (days: number) => iso(Date.now() - days * DAY);
  return {
    llm: {
      current: "qwen3:4b",
      available: [
        { name: "qwen3:4b", size: 2_620_000_000, modified_at: d(12) },
        { name: "qwen3:8b", size: 5_230_000_000, modified_at: d(9) },
        { name: "llama3.2:3b", size: 2_020_000_000, modified_at: d(30) },
        { name: "gemma3:4b", size: 3_340_000_000, modified_at: d(21) },
        { name: "nomic-embed-text:latest", size: 274_000_000, modified_at: d(40) },
      ],
    },
    embedding: { current: "nomic-embed-text" },
    whisper: { current: "small", options: ["tiny", "base", "small", "medium", "large-v3", "large-v3-turbo"] },
    tts: { current: "piper", voices: ["en_US-ljspeech-medium", "en_US-amy-medium", "en_GB-alba-medium", "de_DE-thorsten-medium", "es_ES-davefx-medium"] },
  };
}

export function buildHealth(active: number): Health {
  return {
    ok: true,
    version: "2.0.0",
    llm: { ok: true, backend: "ollama", model: "qwen3:4b", url: "http://ollama:11434", available_models: ["qwen3:4b", "qwen3:8b", "llama3.2:3b", "gemma3:4b"] },
    embedding: { ok: true, backend: "ollama", model: "nomic-embed-text", dimensions: 768 },
    search: { ok: true, url: "http://searxng:8080", engines: 7 },
    stt: { ok: true, backend: "faster-whisper", model: "small", loaded: true, device: "cpu", compute_type: "int8" },
    vad: { ok: true, backend: "silero", threshold_db: -42 },
    tts: { ok: true, backend: "piper", voice: "en_US-ljspeech-medium" },
    database: { ok: true, backend: "sqlite", detail: "data/lumi.db · 48.2 MB" },
    redis: { ok: false, url: "redis://redis:6379/0", error: "Connection refused (redis:6379). Falling back to the in-process event bus." },
    bots: { active, limit: 4 },
  };
}

// ------------------------------------------------------------------ companion (v2)

/** Recent meetings Lumi noticed, newest first. The first one is still waiting for an answer. */
export function buildDetections(now = Date.now()): Detection[] {
  const at = (msAgo: number) => iso(now - msAgo);
  return [
    { id: "det-7c1e", app: "google_meet", source: "extension", title: "Partner call: Northwind onboarding", url: "https://meet.google.com/kfp-qwzt-rvn", decision: "ask", reason: "Your default: always ask", created_at: at(40_000), expires_at: iso(now + 20 * MIN), status: "pending", meeting_id: null },
    { id: "det-5a90", app: "teams", source: "calendar", title: "Design review", url: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_design", decision: "join", reason: "On your calendar", created_at: at(2 * HOUR + 4 * MIN), expires_at: at(2 * HOUR + 3 * MIN), status: "joined", meeting_id: null },
    { id: "det-3b24", app: "zoom", source: "desktop", title: "1:1 with Sam", url: "", decision: "ask", reason: "Your default: always ask", created_at: at(5 * HOUR), expires_at: at(5 * HOUR - 45_000), status: "declined", meeting_id: null },
    { id: "det-1f6d", app: "slack", source: "desktop", title: "Huddle in #launch", url: "", decision: "ignore", reason: "Your setting for Slack huddles: never join", created_at: at(DAY + 2 * HOUR), expires_at: at(DAY + 2 * HOUR), status: "declined", meeting_id: null },
    { id: "det-0e88", app: "google_meet", source: "desktop", title: "Spring launch review", url: "https://meet.google.com/abc-defg-hij", decision: "quiet", reason: "Joined quietly while you were presenting", created_at: at(DAY + 5 * HOUR), expires_at: at(DAY + 5 * HOUR), status: "joined", meeting_id: null },
  ];
}

/** A detection that the demo "notices" a few seconds after the dashboard opens, to show the live prompt. */
export function demoIncomingDetection(now = Date.now()): Detection {
  return { id: `det-${Math.random().toString(16).slice(2, 6)}`, app: "zoom", source: "desktop", title: "Photo shoot check-in", url: "", decision: "ask", reason: "Your default: always ask", created_at: iso(now), expires_at: iso(now + 45_000), status: "pending", meeting_id: null };
}

/** First-run setup. `ready: false` shows the setup banner (open the demo with `&setup=1`). */
export function buildSetup(ready: boolean, profile: "standard" | "light" = "standard"): SetupStatus {
  const light = profile === "light";
  const comps: SetupStatus["components"] = [
    { id: "runtime", name: "Lumi engine", description: "Runs everything on this computer", size_bytes: 38_000_000, status: "ready", downloaded_bytes: 38_000_000 },
    { id: "llm", name: "Language model", description: "Understands questions and writes answers and notes", size_bytes: light ? 1_280_000_000 : 2_500_000_000, status: "missing", downloaded_bytes: 0 },
    { id: "whisper", name: "Speech recognition", description: "Turns what people say into text", size_bytes: light ? 148_000_000 : 488_000_000, status: "missing", downloaded_bytes: 0 },
    { id: "embedding", name: "Meeting memory", description: "Finds things said in earlier meetings", size_bytes: 140_000_000, status: "missing", downloaded_bytes: 0 },
    { id: "voice", name: "Voice", description: "Lets Lumi answer out loud", size_bytes: 63_000_000, status: "missing", downloaded_bytes: 0 },
    { id: "vad", name: "Speech detection", description: "Notices when someone starts and stops talking", size_bytes: 2_300_000, status: "ready", downloaded_bytes: 2_300_000 },
  ];
  return {
    ready,
    profile,
    disk_free_bytes: 118_400_000_000,
    components: ready ? comps.map((c) => ({ ...c, status: "ready", downloaded_bytes: c.size_bytes })) : comps,
  };
}
