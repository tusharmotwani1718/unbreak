"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Check, ChevronLeft, ChevronRight, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";
import type { AttemptView, ExamQuestion, ExamSection } from "@unbreak/shared";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import { formatClock, plural } from "@/lib/format";
import { reachSection, saveAnswer, submitAttempt } from "../actions";

type SaveStatus = "saving" | "saved" | "error";

/**
 * Step 2: the online-only exam runner. Every answer goes straight to the server.
 * (Step 3 replaces this path with IndexedDB + a sequenced sync queue.)
 */
export function ExamRunner({ view }: { view: AttemptView }) {
  const router = useRouter();
  const [sections, setSections] = useState<ExamSection[]>(view.sections);
  const [furthest, setFurthest] = useState(view.furthestSection);
  const [current, setCurrent] = useState(view.furthestSection);
  const [answers, setAnswers] = useState<Record<string, string>>(view.answers);
  const [status, setStatus] = useState<Record<string, SaveStatus>>({});
  const [unlocking, setUnlocking] = useState(false);
  const [confirmingSubmit, setConfirmingSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const total = sections.reduce((n, s) => n + s.questionCount, 0);
  const answeredCount = Object.keys(answers).length;
  const section = sections.find((s) => s.position === current)!;
  const isLastSection = current === sections.length;

  // ---- closing ------------------------------------------------------------
  const closed = useRef(false);
  const closeAttempt = useCallback(
    async (reason: "submit" | "timeout") => {
      if (closed.current) return;
      closed.current = true;
      setSubmitting(true);
      const result = await submitAttempt(view.attemptId);
      if (!result.ok && result.code !== "ATTEMPT_CLOSED") {
        closed.current = false;
        setSubmitting(false);
        toast.error(result.error);
        return;
      }
      if (reason === "timeout") toast.info("Time's up. Your answers have been submitted.");
      router.refresh();
    },
    [router, view.attemptId],
  );

  const onAttemptClosed = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    toast.info("This attempt has ended.");
    router.refresh();
  }, [router]);

  const remaining = useCountdown(view.deadlineAt, view.serverNow, () => closeAttempt("timeout"));

  // ---- saving answers: one request at a time, latest choice per question wins
  const queued = useRef(new Map<string, string | null>());
  const pumping = useRef(false);

  const pump = useCallback(async () => {
    if (pumping.current) return;
    pumping.current = true;
    while (queued.current.size > 0 && !closed.current) {
      const [questionId, optionId] = queued.current.entries().next().value!;
      queued.current.delete(questionId);
      setStatus((s) => ({ ...s, [questionId]: "saving" }));

      const result = await saveAnswer(view.attemptId, questionId, optionId);
      if (!result.ok && result.code === "ATTEMPT_CLOSED") {
        onAttemptClosed();
        break;
      }
      // A newer choice for this question may have been queued meanwhile; its
      // own save will set the final status.
      if (!queued.current.has(questionId)) {
        setStatus((s) => ({ ...s, [questionId]: result.ok ? "saved" : "error" }));
      }
      if (!result.ok) toast.error(result.error);
    }
    pumping.current = false;
  }, [view.attemptId, onAttemptClosed]);

  const choose = (questionId: string, optionId: string | null) => {
    setAnswers((prev) => {
      const next = { ...prev };
      if (optionId) next[questionId] = optionId;
      else delete next[questionId];
      return next;
    });
    queued.current.set(questionId, optionId);
    pump();
  };

  // ---- section navigation -------------------------------------------------
  async function goTo(position: number) {
    if (position <= furthest) {
      setCurrent(position);
      window.scrollTo({ top: 0 });
      return;
    }
    setUnlocking(true);
    const result = await reachSection(view.attemptId, position);
    setUnlocking(false);
    if (!result.ok) {
      if (result.code === "ATTEMPT_CLOSED") onAttemptClosed();
      else toast.error(result.error);
      return;
    }
    setSections(result.sections);
    setFurthest(result.furthestSection);
    setCurrent(position);
    window.scrollTo({ top: 0 });
  }

  const lowTime = remaining < 60_000;
  const warnTime = remaining < 5 * 60_000;

  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate font-semibold">{view.examTitle}</p>
            <p className="text-xs text-muted-foreground">
              {answeredCount}/{total} answered
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span
              role="timer"
              aria-label="Time remaining"
              className={cn(
                "rounded-md px-2 py-1 font-mono text-lg tabular-nums",
                lowTime ? "bg-destructive/10 text-destructive" : warnTime ? "bg-amber-500/10 text-amber-600" : "",
              )}
            >
              {formatClock(remaining)}
            </span>
            <Button onClick={() => setConfirmingSubmit(true)} disabled={submitting}>
              Submit
            </Button>
          </div>
        </div>

        <nav aria-label="Sections" className="mx-auto flex max-w-4xl gap-1 overflow-x-auto px-4 pb-2">
          {sections.map((s) => {
            const unlocked = s.position <= furthest;
            return (
              <button
                key={s.id}
                type="button"
                disabled={!unlocked}
                onClick={() => goTo(s.position)}
                aria-current={s.position === current ? "step" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-1 rounded-md px-3 py-1.5 text-sm transition-colors",
                  s.position === current
                    ? "bg-primary text-primary-foreground"
                    : unlocked
                      ? "hover:bg-muted"
                      : "cursor-not-allowed text-muted-foreground",
                )}
              >
                {!unlocked && <Lock className="size-3" aria-label="Locked" />}
                {s.position}. {s.title}
              </button>
            );
          })}
        </nav>
      </header>

      {confirmingSubmit && (
        <div className="border-b bg-muted/50">
          <div className="mx-auto flex max-w-4xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm">
              Submit now?{" "}
              {total - answeredCount > 0
                ? `${plural(total - answeredCount, "question")} still unanswered.`
                : "All questions answered."}{" "}
              You can&apos;t change answers after submitting.
            </p>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setConfirmingSubmit(false)} disabled={submitting}>
                Keep working
              </Button>
              <Button onClick={() => closeAttempt("submit")} disabled={submitting}>
                {submitting ? "Submitting…" : "Submit exam"}
              </Button>
            </div>
          </div>
        </div>
      )}

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4 px-4 py-6">
        <h2 className="text-xl font-semibold tracking-tight">
          Section {section.position}: {section.title}
        </h2>

        {section.questions?.map((q) => (
          <QuestionCard
            key={q.id}
            question={q}
            selected={answers[q.id] ?? null}
            status={status[q.id]}
            disabled={submitting}
            onChoose={(optionId) => choose(q.id, optionId)}
          />
        ))}

        <div className="flex items-center justify-between gap-2 pt-2">
          <Button variant="outline" disabled={current === 1 || unlocking} onClick={() => goTo(current - 1)}>
            <ChevronLeft /> Previous section
          </Button>
          {isLastSection ? (
            <Button onClick={() => setConfirmingSubmit(true)} disabled={submitting}>
              Finish &amp; submit
            </Button>
          ) : (
            <Button disabled={unlocking} onClick={() => goTo(current + 1)}>
              {unlocking ? <Loader2 className="animate-spin" /> : null}
              Next section <ChevronRight />
            </Button>
          )}
        </div>
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------

function QuestionCard({
  question,
  selected,
  status,
  disabled,
  onChoose,
}: {
  question: ExamQuestion;
  selected: string | null;
  status: SaveStatus | undefined;
  disabled: boolean;
  onChoose: (optionId: string | null) => void;
}) {
  const name = `q-${question.id}`;

  return (
    <section aria-labelledby={`${name}-prompt`} className="flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-start justify-between gap-3">
        <p id={`${name}-prompt`} className="font-medium">
          <span className="text-muted-foreground">Q{question.position}.</span> {question.prompt}
        </p>
        <SaveIndicator status={status} />
      </div>
      <RadioGroup
        aria-labelledby={`${name}-prompt`}
        value={selected}
        onValueChange={(value) => onChoose(value as string)}
        disabled={disabled}
      >
        {question.options.map((o) => (
          <Label
            key={o.id}
            htmlFor={`${name}-${o.id}`}
            className={cn(
              "flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 font-normal transition-colors hover:bg-muted/50",
              selected === o.id && "border-primary bg-primary/5",
            )}
          >
            <RadioGroupItem id={`${name}-${o.id}`} value={o.id} />
            <span>{o.text}</span>
          </Label>
        ))}
      </RadioGroup>
      {selected && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start text-muted-foreground"
          disabled={disabled}
          onClick={() => onChoose(null)}
        >
          Clear selection
        </Button>
      )}
    </section>
  );
}

function SaveIndicator({ status }: { status: SaveStatus | undefined }) {
  if (!status) return null;
  const map = {
    saving: { icon: <Loader2 className="size-3.5 animate-spin" />, text: "Saving", cls: "text-muted-foreground" },
    saved: { icon: <Check className="size-3.5" />, text: "Saved", cls: "text-muted-foreground" },
    error: { icon: <AlertCircle className="size-3.5" />, text: "Not saved", cls: "text-destructive" },
  }[status];
  return (
    <span className={cn("flex shrink-0 items-center gap-1 text-xs", map.cls)} aria-live="polite">
      {map.icon}
      {map.text}
    </span>
  );
}

// ---------------------------------------------------------------------------

/**
 * Milliseconds left until the deadline. The offset comes from the database
 * clock (serverNow), and time is then measured with performance.now(), which
 * is monotonic: changing the device clock doesn't move the timer.
 */
function useCountdown(deadlineAt: string, serverNow: string, onExpire: () => void) {
  const initial = Date.parse(deadlineAt) - Date.parse(serverNow);
  const [remaining, setRemaining] = useState(initial);
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onExpireRef.current = onExpire;
  });

  useEffect(() => {
    const endsAt = performance.now() + initial;
    let expired = false;
    const id = setInterval(() => {
      const left = endsAt - performance.now();
      setRemaining(left);
      if (left <= 0 && !expired) {
        expired = true;
        onExpireRef.current();
      }
    }, 250);
    return () => clearInterval(id);
  }, [initial]);

  return remaining;
}
