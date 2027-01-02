const CASES = [
  { id: "sales", label: "Sales", text: "Stay in the conversation. Lumi keeps the customer's questions, objections and next steps.", ask: "What did they say about delivery dates?" },
  { id: "students", label: "Students", text: "Lectures and study groups, searchable later, with the transcript translated if you need it.", ask: "What's in next week's test?" },
  { id: "teams", label: "Teams", text: "Standups and reviews that end with owners and dates, sent to your task tool.", ask: "Who is doing what?" },
  { id: "founders", label: "Founders", text: "Investor and customer calls you can search months later, down to the exact words.", ask: "What did we promise Northwind last month?" },
];

/** Who uses Lumi, in four plain columns. */
export function UseCases() {
  return (
    <section id="use-cases" aria-labelledby="use-cases-title" className="scroll-mt-24 px-5 pt-24 sm:px-8 sm:pt-32">
      <div className="mx-auto max-w-[1152px]">
        <p className="mono text-[12px] text-muted">
          05<span className="px-2 opacity-40">/</span>Use cases
        </p>
        <h2 id="use-cases-title" className="mt-4 max-w-[20ch] text-title text-ink">
          Made for the calls <em>you actually have.</em>
        </h2>
        <ul className="mt-10 grid border-t border-line sm:grid-cols-2 lg:grid-cols-4">
          {CASES.map((c, i) => (
            <li key={c.id} className={"border-b border-line py-8 sm:px-6 lg:border-b-0 " + (i > 0 ? "lg:border-l" : "lg:pl-0") + (i % 2 ? " sm:border-l" : " sm:pl-0")}>
              <h3 className="text-[16px] font-medium text-ink">{c.label}</h3>
              <p className="mt-2 text-[15px] leading-[1.55] text-muted">{c.text}</p>
              <p className="mono mt-5 text-[12.5px] leading-relaxed text-muted">“Hey Lumi, {c.ask.charAt(0).toLowerCase() + c.ask.slice(1)}”</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
