import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { AttemptRow } from "@/lib/data/attempts";
import type { ExamSummary } from "@/lib/data/exams";
import { examWindow } from "@/lib/data/lobby";
import { formatDuration, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import { StartButton } from "./start-button";

// One exam on the student's list: a coloured strip and pill for where the
// student stands with it, when it runs, and the one thing to do next.

export type Status = "in_progress" | "live" | "lobby" | "upcoming" | "not_started" | "completed" | "expired" | "ended";

/** List order: what needs the student's attention first. */
export const STATUS_ORDER: Status[] = ["in_progress", "live", "lobby", "upcoming", "not_started", "completed", "expired", "ended"];

const STATUS: Record<Status, { label: string; strip: string; pill: string }> = {
  in_progress: { label: "In progress", strip: "bg-chart-2", pill: "bg-chart-2/12 text-blue-700 dark:text-blue-300" },
  live: { label: "Live now", strip: "bg-primary", pill: "bg-primary/20 text-[#006239] dark:text-primary" },
  lobby: { label: "Lobby open", strip: "bg-chart-4", pill: "bg-chart-4/15 text-amber-700 dark:text-amber-300" },
  upcoming: { label: "Upcoming", strip: "bg-chart-3", pill: "bg-chart-3/12 text-violet-700 dark:text-violet-300" },
  not_started: { label: "Not started", strip: "bg-foreground/15", pill: "bg-foreground/5 text-foreground/65" },
  completed: { label: "Completed", strip: "bg-[#006239] dark:bg-primary", pill: "bg-primary/20 text-[#006239] dark:text-primary" },
  expired: { label: "Time ran out", strip: "bg-foreground/30", pill: "bg-foreground/5 text-foreground/65" },
  ended: { label: "Ended", strip: "bg-foreground/30", pill: "bg-foreground/5 text-foreground/65" },
};

/** Where the student stands with an exam (attempts: theirs for this exam, newest first). */
export function examStatus(exam: ExamSummary, attempts: AttemptRow[], now: number): Status {
  const inProgress = attempts.find((a) => a.status === "in_progress");
  const last = attempts.find((a) => a.status !== "in_progress");
  if (inProgress) return "in_progress";
  const w = examWindow(exam);
  if (w.startsAt && w.endsAt && w.lobbyOpensAt) {
    if (now >= Date.parse(w.endsAt)) return last ? (last.status === "submitted" ? "completed" : "expired") : "ended";
    if (last) return last.status === "submitted" ? "completed" : "expired";
    if (now >= Date.parse(w.startsAt)) return "live";
    return now >= Date.parse(w.lobbyOpensAt) ? "lobby" : "upcoming";
  }
  if (last) return last.status === "submitted" ? "completed" : "expired";
  return "not_started";
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** "Dec 6, 2026 · 7:30 PM – 8:00 PM", or both full dates when it spans days. */
function schedule(startsAt: string, endsAt: string) {
  return day(startsAt) === day(endsAt)
    ? `${day(startsAt)} · ${time(startsAt)} – ${time(endsAt)}`
    : `${day(startsAt)} ${time(startsAt)} – ${day(endsAt)} ${time(endsAt)}`;
}

const action = "inline-flex h-8 shrink-0 items-center gap-0.5 rounded-full pr-2 pl-3.5 text-sm font-medium whitespace-nowrap transition-colors";

export function ExamCard({ exam, attempts, now }: { exam: ExamSummary; attempts: AttemptRow[]; now: number }) {
  const inProgress = attempts.find((a) => a.status === "in_progress");
  const finished = attempts.filter((a) => a.status !== "in_progress");
  const last = finished[0];
  const status = examStatus(exam, attempts, now);
  const ui = STATUS[status];
  const w = examWindow(exam);

  return (
    <article
      className="flex flex-col overflow-hidden rounded-2xl border bg-card shadow-xs transition-shadow hover:shadow-md"
      data-testid="exam-card"
      data-status={status}
    >
      <div className={cn("h-1.5", ui.strip)} />
      <div className="flex flex-1 flex-col gap-4 p-5">
        <div className="flex flex-col gap-1">
          <h2 className="text-base leading-snug font-medium">{exam.title}</h2>
          {exam.description && <p className="line-clamp-2 text-sm text-foreground/55">{exam.description}</p>}
        </div>

        <dl className="flex flex-col gap-0.5 text-sm">
          <dt className="text-xs text-foreground/50">{inProgress ? "Ends" : w.startsAt ? "Test date" : "Availability"}</dt>
          <dd>
            {inProgress
              ? `${day(inProgress.deadlineAt)} · ${time(inProgress.deadlineAt)}`
              : w.startsAt && w.endsAt
                ? schedule(w.startsAt, w.endsAt)
                : "Any time"}
          </dd>
          <dd className="mt-1 text-xs text-foreground/50">
            {formatDuration(exam.durationSeconds)} · {plural(exam.sectionCount, "section")} · {plural(exam.questionCount, "question")}
          </dd>
        </dl>

        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap", ui.pill)}>{ui.label}</span>
          <NextStep exam={exam} status={status} last={last} pastCount={finished.length} now={now} />
        </div>
      </div>
    </article>
  );
}

/**
 * On-demand exam: Start (again). Scheduled exam: the lobby until it starts
 * (sections download there, encrypted), Start once it has (a late arrival
 * downloads as it goes), the result once it's over.
 */
function NextStep({
  exam,
  status,
  last,
  pastCount,
  now,
}: {
  exam: ExamSummary;
  status: Status;
  last: AttemptRow | undefined;
  pastCount: number;
  now: number;
}) {
  const primary = cn(action, "bg-primary text-primary-foreground hover:bg-primary/85");
  const quiet = cn(action, "text-foreground/70 hover:bg-muted hover:text-foreground");
  const result = last && (
    <Link href={`/exam/${last.id}`} className={quiet} title={plural(pastCount, "past attempt")}>
      View result <ChevronRight className="size-4" />
    </Link>
  );

  switch (status) {
    case "in_progress":
      return <StartButton examId={exam.id} label="Resume" className={primary} />;
    case "lobby":
    case "upcoming":
      return (
        <Link href={`/lobby/${exam.id}`} className={status === "lobby" ? primary : quiet}>
          {status === "lobby" ? "Enter lobby" : "Lobby"} <ChevronRight className="size-4" />
        </Link>
      );
    case "live":
    case "not_started":
      return <StartButton examId={exam.id} label="Start" className={primary} />;
    case "completed":
    case "expired": {
      // Another attempt is possible any time for an on-demand exam, and while a scheduled one is running.
      const w = examWindow(exam);
      const canRetake = !w.startsAt || !w.endsAt || (now >= Date.parse(w.startsAt) && now < Date.parse(w.endsAt));
      return canRetake ? (
        <span className="flex items-center gap-1">
          {result}
          <StartButton examId={exam.id} label="Retake" className={quiet} />
        </span>
      ) : (
        result
      );
    }
    case "ended":
      return null;
  }
}
