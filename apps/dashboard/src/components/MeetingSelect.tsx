import { meetingTitle, when } from "../lib/format";
import type { Meeting } from "../lib/types";
import { Select } from "./ui/select";

export function MeetingSelect({ meetings, value, onChange, allLabel, className, filter }: {
  meetings: Meeting[];
  value: string;
  onChange: (id: string) => void;
  /** When set, an "all meetings" option with value "" is offered. */
  allLabel?: string;
  className?: string;
  filter?: (m: Meeting) => boolean;
}) {
  const list = filter ? meetings.filter(filter) : meetings;
  return (
    <Select
      aria-label="Meeting"
      className={className}
      value={value}
      onValueChange={onChange}
      placeholder="Choose a meeting"
      options={[
        ...(allLabel !== undefined ? [{ value: "", label: allLabel }] : []),
        ...list.map((m) => ({ value: m.id, label: meetingTitle(m), hint: when(m.started_at ?? m.created_at) })),
      ]}
    />
  );
}
