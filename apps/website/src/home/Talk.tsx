import { COMMANDS } from "./Commands";

const SLASH: [string, string][] = [
  ["/summary", "The notes so far"],
  ["/actions", "Who is doing what"],
  ["/translate hi", "The last few minutes in Hindi"],
  ["/search", "Find where something was said"],
  ["/recap", "Draft the follow-up email"],
  ["/stop", "Lumi stops listening"],
];

/** "Hey Lumi": what people say out loud, and the same things as slash commands. */
export function Talk() {
  return (
    <section id="hey-lumi" aria-labelledby="talk-title" className="scroll-mt-24 px-5 pt-24 sm:px-8 sm:pt-32">
      <div className="mx-auto max-w-[1152px]">
        <p className="mono text-[12px] text-muted">
          04<span className="px-2 opacity-40">/</span>Hey Lumi
        </p>
        <h2 id="talk-title" className="mt-4 max-w-[20ch] text-title text-ink">
          Say it out loud. <em>It shows up on screen.</em>
        </h2>
        <div className="mt-10 grid gap-10 border-t border-line pt-8 lg:grid-cols-2 lg:gap-16">
          <div>
            <h3 className="text-[15px] font-medium text-ink">Things people say</h3>
            <ul className="mt-4 divide-y divide-line border-y border-line">
              {COMMANDS.map((c) => (
                <li key={c.id} className="flex items-center gap-3 py-3 text-[16px] text-ink">
                  <c.icon size={16} strokeWidth={1.6} className="shrink-0 text-muted" />
                  <span>
                    <span className="text-muted">Hey Lumi, </span>
                    {c.say.charAt(0).toLowerCase() + c.say.slice(1)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-[15px] font-medium text-ink">Or type it in the call chat</h3>
            <ul className="mt-4 divide-y divide-line border-y border-line">
              {SLASH.map(([c, what]) => (
                <li key={c} className="grid grid-cols-[7.5rem_1fr] items-center py-3 text-[15px]">
                  <code className="mono text-[13.5px] text-ink">{c}</code>
                  <span className="text-muted">{what}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
