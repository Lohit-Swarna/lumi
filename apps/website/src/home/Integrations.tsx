import { MARKS } from "../lib/brands";
import { BrandMark } from "./WorksWith";

const GROUPS: { title: string; note: string; now: string[]; soon?: string[] }[] = [
  { title: "Meeting apps", note: "Lumi joins under its own name", now: ["googlemeet", "teams", "zoom"] },
  { title: "Calendar", note: "Read-only, to know what's coming up", now: ["googlecalendar"] },
  { title: "Chat", note: "Post the recap to a channel", now: ["slack", "discord"] },
  { title: "Docs and wikis", note: "Save the notes as a page", now: ["notion", "googledocs", "confluence"] },
  { title: "Task tools", note: "Turn to-dos into tasks", now: ["linear", "jira", "github", "asana", "trello", "clickup", "todoist"] },
  { title: "CRM", note: "Log the call on the deal", now: ["hubspot", "salesforce"] },
  { title: "Anything else", note: "A signed webhook to your own code", now: ["zapier", "make"] },
];

function Item({ id, soon }: { id: string; soon?: boolean }) {
  const b = MARKS[id];
  if (!b) return null;
  return (
    <li className={"flex items-center gap-2 text-[14.5px] " + (soon ? "text-muted" : "text-ink")}>
      <BrandMark brand={b} size={16} mono={soon} />
      {b.name}
      {soon && <span className="text-[12px] text-muted">(soon)</span>}
    </li>
  );
}

/** Where Lumi works and where it sends notes, as a plain table. */
export function Integrations() {
  return (
    <section id="integrations" aria-labelledby="integrations-title" className="scroll-mt-24 px-5 pt-24 sm:px-8 sm:pt-32">
      <div className="mx-auto max-w-[1152px]">
        <p className="mono text-[12px] text-muted">
          06<span className="px-2 opacity-40">/</span>Integrations
        </p>
        <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-end lg:gap-16">
          <h2 id="integrations-title" className="max-w-[18ch] text-title text-ink">
            Notes go <em>where your team works.</em>
          </h2>
          <p className="max-w-[30rem] text-[17px] leading-[1.6] text-muted">You always see a preview first, and nothing is shared on its own.</p>
        </div>
        <dl className="mt-10 border-t border-line">
          {GROUPS.map((g) => (
            <div key={g.title} className="grid gap-3 border-b border-line py-5 sm:grid-cols-[15rem_1fr] sm:gap-8">
              <dt>
                <span className="block text-[15px] font-medium text-ink">{g.title}</span>
                <span className="block text-[13.5px] text-muted">{g.note}</span>
              </dt>
              <dd>
                <ul className="flex flex-wrap gap-x-6 gap-y-2.5 pt-0.5">
                  {g.now.map((id) => <Item key={id} id={id} />)}
                  {g.soon?.map((id) => <Item key={id} id={id} soon />)}
                </ul>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
