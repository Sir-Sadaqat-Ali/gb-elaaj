type RxLine = {
  drug: string;
  strength?: string;
  frequency: string;
  durationDays: number;
  notes?: string;
};

type RxData = {
  diagnosis?: string;
  notes?: string;
  lines?: RxLine[];
};

export function PrescriptionLines({ data }: { data: unknown }) {
  if (!data || typeof data !== "object") return null;
  const rx = data as RxData;
  if (!Array.isArray(rx.lines) || rx.lines.length === 0) return null;

  return (
    <ul className="mt-2.5 space-y-1.5 rounded-md border border-ge-border bg-ge-soft-bg/60 p-2.5">
      {rx.lines.map((line, idx) => (
        <li key={idx} className="text-[12px] text-ge-ink">
          <span className="font-semibold">{line.drug}</span>
          {line.strength ? <span className="text-ge-muted"> ({line.strength})</span> : null}
          <span className="text-ge-muted"> · {line.frequency} · {line.durationDays} {line.durationDays === 1 ? "day" : "days"}</span>
          {line.notes ? <div className="text-[11px] text-ge-muted">{line.notes}</div> : null}
        </li>
      ))}
    </ul>
  );
}
