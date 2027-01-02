import { asset, Shot } from "../components/Marks";

type Point = { title: string; text: string };

function Chapter({ id, n, label, title, rest, text, points, children }: { id?: string; n: string; label: string; title: string; rest: string; text: string; points: Point[]; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${label}-title`} className="scroll-mt-24 px-5 pt-24 sm:px-8 sm:pt-32">
      <div className="mx-auto max-w-[1152px]">
        <p className="mono text-[12px] text-muted">
          {n}
          <span className="px-2 opacity-40">/</span>
          {label}
        </p>
        <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-end lg:gap-16">
          <h2 id={`${label}-title`} className="max-w-[18ch] text-title text-ink">
            {title} <em>{rest}</em>
          </h2>
          <p className="max-w-[30rem] text-[17px] leading-[1.6] text-muted">{text}</p>
        </div>
        <div className="mt-10">{children}</div>
        <ul className="mt-10 grid gap-8 border-t border-line pt-8 sm:grid-cols-3">
          {points.map((p) => (
            <li key={p.title}>
              <h3 className="text-[15px] font-medium text-ink">{p.title}</h3>
              <p className="mt-1.5 text-[15px] leading-[1.55] text-muted">{p.text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** What Lumi does, in the order it happens: before, during and after a call. Every picture is the real app. */
export function Product() {
  return (
    <div id="features">
      <Chapter
        n="01"
        label="Before the call"
        title="It asks first."
        rest="Every time."
        text="When a Meet, Teams or Zoom call starts, a small prompt appears at the edge of your screen. Lumi only joins if you press Join, and it tells you when outside guests are on the invite."
        points={[
          { title: "Your rules per app", text: "Always ask, join on its own, only for calendar meetings, or never." },
          { title: "Under its own name", text: "It joins as Lumi and says hello in the chat as an AI assistant." },
          { title: "Pause any time", text: "Pause for an hour or until tomorrow from the menu bar." },
        ]}
      >
        <div className="app-window bg-black">
          <img src={asset("shots/prompt.webp")} width={1800} height={500} loading="lazy" decoding="async" alt="Lumi's prompt at the edge of the screen: Hey, can I join in? Weekly launch sync. Outside guests are on the invite. Join or Not now." />
        </div>
      </Chapter>

      <Chapter
        n="02"
        label="During the call"
        title="Ask it something."
        rest="It answers with sources."
        text="Say “Hey Lumi” and ask. The answer shows up with the pages it came from, and you decide whether Lumi posts it in the chat or says it out loud."
        points={[
          { title: "Searches only when you say", text: "Questions that need the web ask you first, and only the search words go out." },
          { title: "Hindi and Hinglish too", text: "It understands Hindi and Hinglish on your computer, and translates as the call goes." },
          { title: "Anyone can stop it", text: "Say “Lumi, stop listening” and it stops at once and leaves." },
        ]}
      >
        <div className="app-window">
          <Shot name="live-focus" width={1865} height={748} alt="A suggested answer during the Weekly launch sync: whether the livestream can run on the hall's internet, with two sources and buttons to post it to the chat or say it out loud." />
        </div>
      </Chapter>

      <Chapter
        n="03"
        label="After the call"
        title="Decisions and to-dos,"
        rest="with names and dates."
        text="When the call ends, the notes are already there: a few lines on what happened, the decisions marked in yellow, and every to-do with who said they'd do it and by when."
        points={[
          { title: "The exact words", text: "The full transcript with speakers and times, searchable across every meeting." },
          { title: "Send it where you work", text: "Post to Slack or Discord, save to Notion, or turn to-dos into tasks in Linear, Jira, Asana and more." },
          { title: "Read it on your phone", text: "Scan a code once and read past meetings on the same Wi-Fi." },
        ]}
      >
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <div className="app-window">
            <Shot name="actions-focus" width={1283} height={723} alt="Four action items from the Spring launch review, each with an owner and a due date." />
          </div>
          <div className="app-window">
            <Shot name="transcript-focus" width={1283} height={563} alt="The transcript of the Spring launch review, with speakers and times." />
          </div>
        </div>
      </Chapter>
    </div>
  );
}
