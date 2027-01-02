import { Calendar, CheckSquare, Handshake, MessagesSquare, NotebookText, Video, Webhook, type LucideIcon } from "lucide-react";
import { IconTile, type Tone } from "../components/ui/IconTile";
import { Spotlight } from "../components/ui/Spotlight";
import { Reveal } from "../components/ui/Reveal";
import { MARKS } from "../lib/brands";
import { BrandMark } from "./WorksWith";

const GROUPS: { title: string; note: string; ids: string[]; icon: LucideIcon; tone: Tone }[] = [
  { icon: Video, tone: "violet", title: "Meeting apps", note: "Lumi joins the call under its own name", ids: ["googlemeet", "teams", "zoom"] },
  { icon: Calendar, tone: "sky", title: "Calendars", note: "Read-only, to know what's coming up", ids: ["googlecalendar"] },
  { icon: MessagesSquare, tone: "rose", title: "Chat", note: "Post the recap to a channel", ids: ["slack", "discord"] },
  { icon: NotebookText, tone: "amber", title: "Docs and wikis", note: "Save the notes as a page", ids: ["notion", "googledocs", "confluence"] },
  { icon: CheckSquare, tone: "mint", title: "Task tools", note: "Turn to-dos into tasks", ids: ["linear", "jira", "asana", "trello", "clickup", "todoist", "github"] },
  { icon: Handshake, tone: "ink", title: "CRM", note: "Log the call on the deal", ids: ["hubspot", "salesforce"] },
];

/** Where Lumi works and where it sends notes, grouped the way Settings groups them. Nothing is shared without a preview first. */
export function Integrations() {
  return (
    <section id="integrations" aria-labelledby="integrations-title" className="px-5 pb-10 pt-28 sm:pt-36">
      <div className="mx-auto max-w-[1180px]">
        <Reveal className="mx-auto max-w-[760px] text-center">
          <p className="text-[15px] font-medium text-violet-brand">Integrations</p>
          <h2 id="integrations-title" className="mt-4 text-title text-ink">
            Notes go <em>where your team works.</em>
          </h2>
          <p className="mx-auto mt-5 max-w-[36rem] text-[18px] leading-relaxed text-muted">
            Send the notes or the to-dos with one click. You always see a preview first, and nothing is shared on its own.
          </p>
        </Reveal>
        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {GROUPS.map((g, k) => (
            <Reveal key={g.title} delay={k * 0.05}>
              <Spotlight className="h-full rounded-2xl p-6">
              <div className="flex items-center gap-3">
                <IconTile icon={g.icon} tone={g.tone} size={38} />
                <div>
                  <h3 className="text-[18px] font-semibold text-ink">{g.title}</h3>
                  <p className="text-[14px] text-muted">{g.note}</p>
                </div>
              </div>
              <ul className="mt-5 flex flex-wrap gap-2">
                {g.ids.map((id) => (
                  <li key={id} className="glass-strong inline-flex items-center gap-2 rounded-xl px-3 py-2 text-[14px] text-ink transition-transform duration-200 hover:-translate-y-0.5">
                    <BrandMark brand={MARKS[id]!} size={17} /> {MARKS[id]!.name}
                  </li>
                ))}
              </ul>
              </Spotlight>
            </Reveal>
          ))}
        </div>
        <Reveal className="glass mt-4 flex flex-col items-start gap-4 rounded-2xl p-6 sm:flex-row sm:items-center">
          <IconTile icon={Webhook} tone="ink" size={44} />
          <div className="flex-1">
            <h3 className="text-[18px] font-semibold text-ink">Anything else, with a webhook</h3>
            <p className="mt-1 text-[14.5px] text-muted">Lumi sends the notes as JSON to Zapier, Make, n8n or your own code, signed so you know it came from Lumi.</p>
          </div>
          <span className="flex items-center gap-2 text-ink">
            <BrandMark brand={MARKS.zapier!} size={22} />
            <BrandMark brand={MARKS.make!} size={22} />
          </span>
        </Reveal>
      </div>
    </section>
  );
}
