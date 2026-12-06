import { cn } from "@/lib/utils";

// The exam's right-hand column: the time left, big, and an overview of where
// the student stands across the whole exam.

const pad = (n: number) => String(n).padStart(2, "0");

/** Time left as HH : MM : SS. Counted from the server's clock (see useCountdown). */
export function TimerCard({ remainingMs, className }: { remainingMs: number; className?: string }) {
  const total = Math.max(0, Math.ceil(remainingMs / 1000));
  const parts = [
    { value: Math.floor(total / 3600), label: "Hrs" },
    { value: Math.floor((total % 3600) / 60), label: "Min" },
    { value: total % 60, label: "Sec" },
  ];
  const low = remainingMs < 60_000;
  const warn = remainingMs < 5 * 60_000;
  return (
    <div
      role="timer"
      aria-label="Time remaining"
      className={cn(
        "rounded-2xl border bg-card px-4 py-5",
        low ? "border-destructive/40 bg-destructive/5" : warn && "border-chart-4/50 bg-chart-4/5",
        className,
      )}
    >
      <div className={cn("flex items-start justify-center gap-2", low ? "text-destructive" : warn && "text-amber-700 dark:text-amber-400")}>
        {parts.map((p, i) => (
          <div key={p.label} className="flex items-start gap-2">
            {i > 0 && <span className="text-3xl leading-none font-light text-foreground/30">:</span>}
            <div className="flex flex-col items-center gap-1">
              <span className="text-4xl leading-none font-medium tabular-nums">{pad(p.value)}</span>
              <span className="text-[11px] text-foreground/45">{p.label}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export type OverviewCounts = { total: number; answered: number; notAnswered: number; notVisited: number; marked: number };

export function Overview({ counts }: { counts: OverviewCounts }) {
  const rows: [string, number][] = [
    ["Total questions", counts.total],
    ["Answered", counts.answered],
    ["Not answered", counts.notAnswered],
    ["Not visited", counts.notVisited],
    ["Marked for review", counts.marked],
  ];
  return (
    <div className="rounded-2xl border bg-card p-4" data-testid="overview">
      <p className="mb-3 border-b pb-2 text-sm font-medium">Overview</p>
      <dl className="grid grid-cols-[1fr_auto] gap-y-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-foreground/65">{label}</dt>
            <dd className="text-right font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
