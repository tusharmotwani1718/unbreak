"use client";

import { HardDriveDownload, Lock } from "lucide-react";
import type { ExamSection } from "@unbreak/shared";
import type { LocalAnswer } from "@/lib/local/db";
import { cn } from "@/lib/utils";

// Every question of the exam, grouped by section and numbered 1..N across
// the exam. Colours say where the student stands with each question (never
// whether it's right: results come at the end). Sections not reached yet are
// locked; the next one can be opened (its key is fetched, or was prefetched).

export type QuestionState = "new" | "visited" | "answered" | "marked" | "answered-marked";

export const STATE_UI: Record<QuestionState, { label: string; className: string }> = {
  new: { label: "Not visited", className: "bg-muted text-foreground/55" },
  visited: { label: "Not answered", className: "border border-foreground/35 bg-card text-foreground" },
  answered: { label: "Answered", className: "bg-primary text-primary-foreground" },
  marked: { label: "Marked for review", className: "bg-chart-3 text-white" },
  "answered-marked": { label: "Answered & marked", className: "bg-chart-3 text-white" },
};

export function questionState(id: string, answers: Record<string, LocalAnswer>, visited: Set<string>, marked: Set<string>): QuestionState {
  const answered = Boolean(answers[id]?.optionId);
  if (marked.has(id)) return answered ? "answered-marked" : "marked";
  if (answered) return "answered";
  return visited.has(id) ? "visited" : "new";
}

type Props = {
  sections: ExamSection[];
  answers: Record<string, LocalAnswer>;
  visited: Set<string>;
  marked: Set<string>;
  current: { position: number; index: number };
  furthest: number;
  /** Sections whose key is on this device. */
  keyed: Record<string, unknown>;
  /** Sections whose box is on this device. */
  downloaded: string[];
  disabled: boolean;
  onSelect: (position: number, index: number) => void;
};

export function QuestionPalette({ sections, answers, visited, marked, current, furthest, keyed, downloaded, disabled, onSelect }: Props) {
  // Questions are numbered across the exam: each section starts after the ones before it.
  const starts = sections.map((_, i) => sections.slice(0, i).reduce((n, s) => n + s.questionCount, 0));
  return (
    <div className="flex flex-col gap-5 rounded-2xl border bg-card p-4" data-testid="question-palette">
      <p className="text-sm font-medium">All questions</p>
      {sections.map((s, si) => {
        const first = starts[si];
        const prefetched = s.position > furthest && Boolean(keyed[s.id]);
        // Reached, prefetched, or the next one (opening it fetches its key, like "Next section").
        const reachable = s.position <= furthest + 1 || prefetched;
        const answeredHere = s.questions?.filter((q) => answers[q.id]?.optionId).length;
        return (
          <section key={s.id} className="flex flex-col gap-2" aria-label={`Section ${s.position}: ${s.title}`}>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className={cn("flex min-w-0 items-center gap-1 font-medium", !reachable && "text-foreground/40")}>
                {!reachable && <Lock className="size-3 shrink-0" aria-label="Locked" />}
                <span className="truncate">
                  {s.position}. {s.title}
                </span>
                {prefetched && downloaded.includes(s.id) && (
                  <HardDriveDownload className="size-3 shrink-0 text-[#006239] dark:text-primary" aria-label="Ready offline" data-testid="ready-offline" />
                )}
              </span>
              {answeredHere !== undefined && (
                <span className="shrink-0 text-foreground/50 tabular-nums">
                  {answeredHere}/{s.questionCount}
                </span>
              )}
            </div>
            <div className="grid grid-cols-8 gap-1.5 sm:grid-cols-10 lg:grid-cols-5">
              {Array.from({ length: s.questionCount }, (_, i) => {
                const q = s.questions?.[i];
                const state = q ? questionState(q.id, answers, visited, marked) : "new";
                const isCurrent = current.position === s.position && current.index === i;
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={disabled || !reachable}
                    onClick={() => onSelect(s.position, i)}
                    aria-label={`Question ${first + i + 1}: ${reachable ? STATE_UI[state].label : "locked"}`}
                    aria-current={isCurrent ? "step" : undefined}
                    data-state={reachable ? state : "locked"}
                    className={cn(
                      "relative flex aspect-square items-center justify-center rounded-lg text-xs font-medium tabular-nums transition-[box-shadow,transform] hover:scale-105 disabled:cursor-not-allowed disabled:hover:scale-100",
                      reachable ? STATE_UI[state].className : "bg-muted/60 text-foreground/30",
                      isCurrent && "ring-2 ring-foreground ring-offset-2 ring-offset-card",
                    )}
                  >
                    {first + i + 1}
                    {state === "answered-marked" && reachable && (
                      <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-card" />
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}

      <ul className="mt-1 grid gap-1.5 border-t pt-4 text-xs text-foreground/65">
        {(Object.keys(STATE_UI) as QuestionState[]).map((state) => (
          <li key={state} className="flex items-center gap-2">
            <span className={cn("relative size-3.5 shrink-0 rounded", STATE_UI[state].className)}>
              {state === "answered-marked" && <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-primary" />}
            </span>
            {STATE_UI[state].label}
          </li>
        ))}
      </ul>
    </div>
  );
}
