"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudOff,
  Eraser,
  HardDrive,
  Loader2,
  MonitorSmartphone,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import type { AttemptView, ExamQuestion } from "@unbreak/shared";
import { QuestionImage } from "@/components/exam/question-image";
import { DebugPanel } from "@/components/network/debug-panel";
import { reportNetworkMode } from "@/components/service-worker";
import { NetworkBadge, OfflineBanner } from "@/components/network/network-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useNetwork } from "@/hooks/use-network";
import { useNow } from "@/hooks/use-now";
import type { DownloadState } from "@/lib/lobby/downloader";
import type { LocalAnswer } from "@/lib/local/db";
import type { SyncState } from "@/lib/local/sync";
import { cn } from "@/lib/utils";
import { formatClock, plural } from "@/lib/format";
import { Overview, TimerCard, type OverviewCounts } from "./exam-side";
import { QuestionPalette } from "./question-palette";
import { useLocalAttempt, type ClockAnchor } from "./use-local-attempt";

/**
 * The exam, one question at a time: the palette of every question on the
 * left, the question in the middle, time and an overview on the right.
 * Every answer is written to IndexedDB first (instant, works offline) and the
 * sync engine sends it to the server.
 */
export function ExamRunner({ view }: { view: AttemptView }) {
  const router = useRouter();
  const network = useNetwork();
  const local = useLocalAttempt(view, network);
  const { sync, sealed, sections, answers } = local;
  const [unlocking, setUnlocking] = useState(false);
  const [confirmingSubmit, setConfirmingSubmit] = useState(false);
  const searchParams = useSearchParams();
  const [debugOpen, setDebugOpen] = useState(() => searchParams.get("debug") === "1");
  /** Question on screen within the current section; null = where the device last was (or the first). */
  const [chosenIndex, setChosenIndex] = useState<number | null>(null);

  // Shift+D toggles the network debug panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.shiftKey && e.key === "D" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        setDebugOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const total = sections.reduce((n, s) => n + s.questionCount, 0);
  const answeredCount = Object.values(answers).filter((a) => a.optionId !== null).length;
  const section = sections.find((s) => s.position === local.current) ?? sections[0];
  const questions = section.questions;
  const savedIndex = questions?.findIndex((q) => q.id === local.savedQuestion) ?? -1;
  const index = Math.min(chosenIndex ?? Math.max(0, savedIndex), Math.max(0, section.questionCount - 1));
  const question = questions?.[index];
  const offset = sections.filter((s) => s.position < section.position).reduce((n, s) => n + s.questionCount, 0);
  const isLastSection = local.current === sections.length;
  const isLastQuestion = index >= section.questionCount - 1;
  const canAnswer = local.ready && !sealed;

  // The question on screen counts as visited (and is where a reload comes back to).
  const { visit } = local;
  const shownId = local.ready ? question?.id : undefined;
  useEffect(() => {
    if (shownId) visit(shownId);
  }, [shownId, visit]);

  // Keep the service worker's idea of the network mode fresh (every snapshot).
  useEffect(() => {
    if (network) reportNetworkMode(network.mode);
  }, [network]);

  // The server says the attempt is over: show its closed page.
  useEffect(() => {
    if (sync.closedStatus) router.refresh();
  }, [sync.closedStatus, router]);

  const remaining = useCountdown(view.deadlineAt, local.clock, local.ready, () => {
    if (sealed) return;
    void local.submit();
    toast.info("Time's up. Your exam was submitted on this device.");
  });

  async function submitNow() {
    setConfirmingSubmit(false);
    await local.submit();
  }

  /** Show question `index` of section `position`, opening that section first if needed. */
  async function show(position: number, target: number) {
    if (position === local.current) {
      setChosenIndex(target);
      return;
    }
    setUnlocking(true);
    const result = await local.goToSection(position);
    setUnlocking(false);
    if (result.ok) {
      setChosenIndex(target);
      window.scrollTo({ top: 0 });
      return;
    }
    if (result.reason === "closed") router.refresh();
    else toast.error(result.message);
  }

  function next() {
    if (!isLastQuestion) setChosenIndex(index + 1);
    else if (!isLastSection) void show(local.current + 1, 0);
    else setConfirmingSubmit(true);
  }

  function previous() {
    if (index > 0) setChosenIndex(index - 1);
    else if (local.current > 1) {
      const prev = sections.find((s) => s.position === local.current - 1);
      void show(local.current - 1, Math.max(0, (prev?.questionCount ?? 1) - 1));
    }
  }

  if (sync.wrongDevice) return <WrongDevice onTakeOver={local.takeOver} />;
  if (local.loadError) return <Blocked title="Can't run the exam here" text={local.loadError} />;

  const seen = new Set([...local.visited, ...Object.keys(answers).filter((id) => answers[id]?.optionId)]);
  const counts: OverviewCounts = {
    total,
    answered: answeredCount,
    notAnswered: Math.max(0, seen.size - answeredCount),
    notVisited: Math.max(0, total - seen.size),
    marked: local.marked.size,
  };

  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate font-semibold">{view.examTitle}</p>
            <p className="truncate text-xs text-foreground/55">
              Section {section.position} of {sections.length} · {section.title}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <NetworkBadge snapshot={network} />
            <SyncBadge sync={sync} />
            <span
              className={cn(
                "rounded-md px-2 py-1 font-mono text-base tabular-nums lg:hidden",
                remaining < 60_000 ? "bg-destructive/10 text-destructive" : remaining < 5 * 60_000 ? "bg-amber-500/10 text-amber-600" : "",
              )}
              aria-hidden
            >
              {formatClock(remaining)}
            </span>
            <Button onClick={() => setConfirmingSubmit(true)} disabled={!canAnswer} className="h-9 rounded-full px-4">
              Submit
            </Button>
          </div>
        </div>
        <OfflineBanner snapshot={network} />
      </header>

      {confirmingSubmit && canAnswer && (
        <div className="border-b bg-muted/50">
          <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm">
              Submit now?{" "}
              {total - answeredCount > 0 ? `${plural(total - answeredCount, "question")} still unanswered.` : "All questions answered."}
              {counts.marked > 0 && ` ${plural(counts.marked, "question")} marked for review.`} You can&apos;t change answers after
              submitting.
            </p>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setConfirmingSubmit(false)}>
                Keep working
              </Button>
              <Button onClick={submitNow}>Submit exam</Button>
            </div>
          </div>
        </div>
      )}

      {sealed ? (
        <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-4 py-6">
          <Sealed sync={sync} answered={answeredCount} total={total} />
        </main>
      ) : !local.ready ? (
        <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-4 py-6">
          <Preparing sync={sync} />
        </main>
      ) : (
        <div className="mx-auto grid w-full max-w-7xl flex-1 items-start gap-6 px-4 py-6 lg:grid-cols-[15rem_minmax(0,1fr)_16rem]">
          <nav aria-label="Questions" className="order-2 lg:sticky lg:top-24 lg:order-1 lg:max-h-[calc(100svh-7rem)] lg:overflow-y-auto">
            <QuestionPalette
              sections={sections}
              answers={answers}
              visited={local.visited}
              marked={local.marked}
              current={{ position: section.position, index }}
              furthest={local.furthest}
              keyed={local.keyed}
              downloaded={local.download.ready}
              disabled={!canAnswer || unlocking}
              onSelect={(position, i) => void show(position, i)}
            />
          </nav>

          <main className="order-1 flex min-w-0 flex-col gap-4 lg:order-2">
            {question ? (
              <QuestionCard
                key={question.id}
                question={question}
                number={offset + index + 1}
                sectionTitle={section.title}
                answer={answers[question.id]}
                confirmedUpTo={sync.confirmedUpTo}
                disabled={!canAnswer}
                marked={local.marked.has(question.id)}
                onToggleMark={() => local.toggleMark(question.id)}
                onChoose={(optionId) => local.choose(question.id, optionId)}
                image={
                  question.image && (
                    <QuestionImage
                      image={question.image}
                      have={local.mediaOnDevice(question.image.id)}
                      offline={network?.mode === "offline"}
                      onVisible={local.focusMedia}
                    />
                  )
                }
              />
            ) : (
              <SectionLoading download={local.download} hasKey={Boolean(local.keyed[section.id])} />
            )}

            <div className="flex items-center justify-between gap-2">
              <Button
                variant="outline"
                className="h-10 rounded-full px-4"
                disabled={(local.current === 1 && index === 0) || unlocking}
                onClick={previous}
              >
                <ChevronLeft /> Previous
              </Button>
              <Button className="h-10 rounded-full px-5" disabled={unlocking || !canAnswer} onClick={next}>
                {unlocking && <Loader2 className="animate-spin" />}
                {!isLastQuestion ? "Next" : !isLastSection ? "Next section" : "Finish"}
                <ChevronRight />
              </Button>
            </div>
          </main>

          <div className="order-3 flex flex-col gap-4 lg:sticky lg:top-24">
            <TimerCard remainingMs={remaining} className="hidden lg:block" />
            <Overview counts={counts} />
          </div>
        </div>
      )}

      {debugOpen && (
        <DebugPanel
          snapshot={network}
          sync={sync}
          prefetch={{ ...local.prefetch, last: local.lastPrefetch }}
          media={{ state: local.media, sectionHd: local.sectionHd }}
          onClose={() => setDebugOpen(false)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function QuestionCard({
  question,
  number,
  sectionTitle,
  answer,
  confirmedUpTo,
  disabled,
  marked,
  onToggleMark,
  onChoose,
  image,
}: {
  question: ExamQuestion;
  number: number;
  sectionTitle: string;
  answer: LocalAnswer | undefined;
  confirmedUpTo: number;
  disabled: boolean;
  marked: boolean;
  onToggleMark: () => void;
  onChoose: (optionId: string | null) => void;
  image?: React.ReactNode;
}) {
  const name = `q-${question.id}`;
  const selected = answer?.optionId ?? null;
  // seq 0 = came from the server's copy; otherwise synced once the server confirmed that event.
  const saved = !answer || answer.seq === 0 ? undefined : answer.seq <= confirmedUpTo ? "synced" : "device";

  return (
    <section aria-labelledby={`${name}-prompt`} data-question={question.id} className="flex flex-col gap-5 rounded-2xl border bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-2xl font-semibold tabular-nums">Q.{number}</span>
          <span className="rounded-full border px-2.5 py-0.5 text-xs text-foreground/65">{sectionTitle}</span>
          <span className="rounded-full border px-2.5 py-0.5 text-xs text-foreground/65">Single choice</span>
        </div>
        <div className="flex items-center gap-3">
          <SaveIndicator state={saved} />
          <Button
            variant="outline"
            size="sm"
            className={cn("rounded-full", marked && "border-chart-3/50 bg-chart-3/10 text-violet-700 hover:bg-chart-3/15 dark:text-violet-300")}
            disabled={disabled}
            onClick={onToggleMark}
            aria-pressed={marked}
            data-testid="mark-for-review"
          >
            {marked ? <BookmarkCheck /> : <Bookmark />}
            {marked ? "Marked for review" : "Mark for review"}
          </Button>
        </div>
      </div>

      <p id={`${name}-prompt`} className="text-lg leading-relaxed">
        {question.prompt}
      </p>
      {image && <div className="max-w-xl">{image}</div>}

      <RadioGroup
        aria-labelledby={`${name}-prompt`}
        value={selected}
        onValueChange={(value) => onChoose(value as string)}
        disabled={disabled}
        className="gap-2.5"
      >
        {question.options.map((o) => (
          <Label
            key={o.id}
            htmlFor={`${name}-${o.id}`}
            className={cn(
              "flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3.5 text-base font-normal transition-colors hover:bg-muted/60",
              selected === o.id && "border-primary bg-primary/10 hover:bg-primary/15",
            )}
          >
            <RadioGroupItem id={`${name}-${o.id}`} value={o.id} className="border-foreground/30" />
            <span className="w-5 text-sm font-medium text-foreground/50">{o.id})</span>
            <span>{o.text}</span>
          </Label>
        ))}
      </RadioGroup>

      <div className="flex justify-start">
        <Button variant="ghost" size="sm" className="rounded-full text-foreground/65" disabled={disabled || !selected} onClick={() => onChoose(null)}>
          <Eraser /> Clear response
        </Button>
      </div>
    </section>
  );
}

function SaveIndicator({ state }: { state: "device" | "synced" | undefined }) {
  if (!state) return null;
  const { icon, text } =
    state === "synced"
      ? { icon: <Check className="size-3.5" />, text: "Saved" }
      : { icon: <HardDrive className="size-3.5" />, text: "Saved on this device" };
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-foreground/55" aria-live="polite">
      {icon}
      {text}
    </span>
  );
}

/** One line on how the outbox is doing (the connection itself has its own badge). */
function SyncBadge({ sync }: { sync: SyncState }) {
  const now = useNow(1000);
  const waiting = sync.pending > 0 ? plural(sync.pending, "change") : null;
  // Seconds until a held-back batch goes out (constrained / slow server).
  const dueIn = sync.nextSendAt === null || sync.syncing ? null : Math.ceil((sync.nextSendAt - now) / 1000);
  const { icon, text, extra, cls } =
    sync.problem === "signed_out"
      ? { icon: <AlertCircle />, text: "Signed out: sign in to sync", extra: null, cls: "text-destructive" }
      : sync.plan.paused || sync.problem === "offline"
        ? { icon: <HardDrive />, text: waiting ? `${waiting} on device` : "Saved on device", extra: null, cls: "text-muted-foreground" }
        : sync.problem === "server"
          ? { icon: <RefreshCw />, text: "Sync problem, retrying", extra: null, cls: "text-amber-600" }
          : waiting && dueIn !== null && dueIn > 1
            ? { icon: <Clock />, text: `${waiting} queued`, extra: ` · sending in ${dueIn}s`, cls: "text-muted-foreground" }
            : waiting
              ? { icon: <Loader2 className="animate-spin" />, text: `Syncing ${waiting}`, extra: null, cls: "text-muted-foreground" }
              : { icon: <Check />, text: "All saved", extra: null, cls: "text-muted-foreground" };
  return (
    <span className={cn("hidden items-center gap-1 text-xs sm:flex [&>svg]:size-3.5", cls)} aria-live="polite">
      {icon}
      {text}
      {/* The ticking part stays out of the live region, so screen readers aren't told every second. */}
      {extra && <span aria-hidden>{extra}</span>}
    </span>
  );
}

/** The section is open but its questions aren't decrypted yet (box still downloading, or no key yet). */
function SectionLoading({ download, hasKey }: { download: DownloadState; hasKey: boolean }) {
  const text =
    download.paused === "offline"
      ? "This section's questions aren't on this device yet. They'll download as soon as you're back online."
      : !hasKey
        ? "Opening this section…"
        : "Downloading this section…";
  return (
    <div className="flex items-center gap-2 rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
      {download.paused === "offline" ? <CloudOff className="size-4" /> : <Loader2 className="size-4 animate-spin" />}
      {text}
    </div>
  );
}

function Preparing({ sync }: { sync: SyncState }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-center text-sm text-muted-foreground">
      <Loader2 className="size-5 animate-spin" />
      <p>{sync.problem === "offline" ? "Waiting for a connection to set up this device…" : "Preparing your exam on this device…"}</p>
    </div>
  );
}

function Sealed({ sync, answered, total }: { sync: SyncState; answered: number; total: number }) {
  const waiting = sync.pending > 0;
  return (
    <Card className="mx-auto w-full max-w-md">
      <CardHeader>
        <div className="flex items-center gap-2">
          {waiting ? <HardDrive className="size-5 text-muted-foreground" /> : <Check className="size-5 text-primary" />}
          <CardTitle>{waiting ? "Submitted on this device" : "Exam submitted"}</CardTitle>
        </div>
        <CardDescription>
          You answered {answered} of {total} questions. Answers can&apos;t be changed anymore.
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        {waiting
          ? sync.problem === "offline"
            ? `You're offline. ${plural(sync.pending, "change")} will be sent automatically when you're back online. Keep this page open.`
            : `Sending ${plural(sync.pending, "change")} to the server…`
          : "Everything reached the server."}
      </CardContent>
    </Card>
  );
}

function WrongDevice({ onTakeOver }: { onTakeOver: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="flex items-center gap-2">
            <MonitorSmartphone className="size-5 text-muted-foreground" />
            <CardTitle>This exam is open on another device</CardTitle>
          </div>
          <CardDescription>
            An attempt runs on one device at a time. You can move it here: this device then continues from what the
            server has. Answers the other device hasn&apos;t sent yet will be lost.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onTakeOver();
              setBusy(false);
            }}
          >
            {busy && <Loader2 className="animate-spin" />}
            Continue on this device
          </Button>
        </CardFooter>
      </Card>
    </main>
  );
}

function Blocked({ title, text }: { title: string; text: string }) {
  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{text}</CardDescription>
        </CardHeader>
      </Card>
    </main>
  );
}

// ---------------------------------------------------------------------------

/**
 * Milliseconds left until the deadline, counted from a server-clock reading
 * (anchor) with performance.now(), which is monotonic: changing the device
 * clock doesn't move the timer. onExpire fires once, and only while enabled.
 */
function useCountdown(deadlineAt: string, anchor: ClockAnchor, enabled: boolean, onExpire: () => void) {
  const deadlineMs = Date.parse(deadlineAt);
  const [remaining, setRemaining] = useState(deadlineMs - anchor.serverMs);
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onExpireRef.current = onExpire;
  });

  useEffect(() => {
    let expired = false;
    const tick = () => {
      const left = deadlineMs - (anchor.serverMs + performance.now() - anchor.perfMs);
      setRemaining(left);
      if (left <= 0 && enabled && !expired) {
        expired = true;
        onExpireRef.current();
      }
    };
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [deadlineMs, anchor, enabled]);

  return remaining;
}
