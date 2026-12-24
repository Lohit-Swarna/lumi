import { DoorClosed, Eye, Plus, Users, X } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import type { GuestMode, Settings } from "../../lib/types";
import { RadioCard, Sub } from "./Joining";

const MODES: { value: GuestMode; title: string; body: string; icon: typeof Eye }[] = [
  { value: "notes_only", title: "Take notes only, don't reply in chat", body: "Lumi still says it's there, transcribes and takes notes, but posts no answers, recaps or doc notices in the call. Answers come to you here.", icon: Eye },
  { value: "allow", title: "Treat like everyone", body: "Guests change nothing: Lumi works the same as in a team meeting.", icon: Users },
  { value: "stay_out", title: "Stay out of calls with outside guests", body: "Lumi doesn't offer to join calendar meetings with outside guests, and leaves a call when a guest joins.", icon: DoorClosed },
];

/** Normalise a team email domain: lower case, no "@" or scheme. Returns "" when it isn't a domain. */
export function cleanDomain(input: string): string {
  const d = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^.*@/, "").replace(/\/.*$/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : "";
}

function ChipList({ label, placeholder, values, onChange, clean, error, disabled }: {
  label: string;
  placeholder: string;
  values: string[];
  onChange: (v: string[]) => void;
  clean: (s: string) => string;
  error: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState("");
  const [bad, setBad] = useState("");
  const errId = `${label.replace(/\W+/g, "-").toLowerCase()}-error`;
  function add() {
    const parts = text.split(/[,;\n]/).map((p) => p.trim()).filter(Boolean);
    if (!parts.length) return;
    const good: string[] = [];
    for (const p of parts) {
      const v = clean(p);
      if (!v) return setBad(error);
      if (!values.some((x) => x.toLowerCase() === v.toLowerCase()) && !good.includes(v)) good.push(v);
    }
    onChange([...values, ...good]);
    setText("");
    setBad("");
  }
  return (
    <div className="rounded-sm border border-line">
      {values.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5 p-2" aria-label={label}>
          {values.map((v) => (
            <li key={v} className="inline-flex h-7 items-center gap-1 rounded-[5px] border border-line bg-surface-2 pl-2 pr-0.5 text-[12.5px]">
              {v}
              <Button size="icon-sm" variant="ghost" className="size-6" aria-label={`Remove ${v}`} disabled={disabled} onClick={() => onChange(values.filter((x) => x !== v))}><X /></Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-3 py-2.5 text-[12px] text-muted">None yet.</p>
      )}
      <div className="flex gap-2 border-t border-line p-2">
        <Input aria-label={label} placeholder={placeholder} value={text} disabled={disabled} className="flex-1"
          aria-invalid={!!bad} aria-describedby={bad ? errId : undefined}
          onChange={(e) => { setText(e.target.value); setBad(""); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <Button variant="outline" icon={<Plus />} disabled={disabled || !text.trim()} onClick={add}>Add</Button>
      </div>
      {bad && <p id={errId} role="alert" className="px-3 pb-2 text-[12px] text-bad">{bad}</p>}
    </div>
  );
}

/** Settings > Guests: how Lumi behaves when people from outside the team are in a call (settings.guests). */
export function GuestsSettings({ guests, set, disabled }: { guests: Settings["guests"]; set: (path: string, value: unknown) => void; disabled?: boolean }) {
  const noList = !guests.team_domains.length && !guests.team_names.length;
  return (
    <div className="space-y-6">
      <Sub title="When outside guests are in a call">
        <div role="radiogroup" aria-label="When outside guests are in a call" className="space-y-2">
          {MODES.map((m) => (
            <RadioCard key={m.value} on={guests.mode === m.value} onSelect={() => set("guests.mode", m.value)} disabled={disabled} icon={m.icon} title={m.title}>
              {m.body}
            </RadioCard>
          ))}
        </div>
      </Sub>
      <Sub title="Who is on your team" description={<>Lumi counts someone as a guest when they're not on this list, or when a calendar invite goes to an email address outside your team's domains.{noList && <span className="text-warn"> With no list, nobody counts as a guest.</span>}</>}>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <div className="text-[12.5px] font-medium">Team email domains</div>
            <ChipList label="Team email domains" placeholder="acme.com" values={guests.team_domains} onChange={(v) => set("guests.team_domains", v)} clean={cleanDomain} error="That doesn't look like an email domain, e.g. acme.com." disabled={disabled} />
          </div>
          <div className="space-y-1.5">
            <div className="text-[12.5px] font-medium">Team member names</div>
            <ChipList label="Team member names" placeholder="Priya Shah" values={guests.team_names} onChange={(v) => set("guests.team_names", v)} clean={(s) => s.replace(/\s+/g, " ").trim().slice(0, 80)} error="Type a name." disabled={disabled} />
          </div>
        </div>
      </Sub>
    </div>
  );
}
