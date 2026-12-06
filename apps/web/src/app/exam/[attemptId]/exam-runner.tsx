"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudOff,
  HardDrive,
  HardDriveDownload,
  Loader2,
  Lock,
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
import { useLocalAttempt, type ClockAnchor } from "./use-local-attempt";

/**
 * Step 3: local-first exam runner. Every answer is written to IndexedDB first
 * (instant, works offline) and the sync engine sends it to the server.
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
  const isLastSection = local.current === sections.length;
  const canAnswer = local.ready && !sealed;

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

  async function goTo(position: number) {
    setUnlocking(true);
    const result = await local.goToSection(position);
    setUnlocking(false);
    if (result.ok) {
      window.scrollTo({ top: 0 });
      return;
    }
    if (result.reason === "closed") router.refresh();
    else toast.error(result.message);
  }

  if (sync.wrongDevice) return <WrongDevice onTakeOver={local.takeOver} />;
  if (local.loadError) return <Blocked title="Can't run the exam here" text={local.loadError} />;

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
            <NetworkBadge snapshot={network} />
            <SyncBadge sync={sync} />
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
            <Button onClick={() => setConfirmingSubmit(true)} disabled={!canAnswer}>
              Submit
            </Button>
          </div>
        </div>

        <nav aria-label="Sections" className="mx-auto flex max-w-4xl gap-1 overflow-x-auto px-4 pb-2">
          {sections.map((s) => {
            // The next section counts as open to click once its key was prefetched (step 8).
            const prefetched = s.position > local.furthest && Boolean(local.keyed[s.id]);
            const readyOffline = prefetched && local.download.ready.includes(s.id);
            const unlocked = s.position <= local.furthest || prefetched;
            return (
              <button
                key={s.id}
                type="button"
                disabled={!unlocked || sealed}
                onClick={() => goTo(s.position)}
                aria-current={s.position === local.current ? "step" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-1 rounded-md px-3 py-1.5 text-sm transition-colors",
                  s.position === local.current
                    ? "bg-primary text-primary-foreground"
                    : unlocked
                      ? "hover:bg-muted"
                      : "cursor-not-allowed text-muted-foreground",
                )}
              >
                {!unlocked && <Lock className="size-3" aria-label="Locked" />}
                {s.position}. {s.title}
                {readyOffline && (
                  <HardDriveDownload className="size-3 text-primary" aria-label="Ready offline" data-testid="ready-offline" />
                )}
              </button>
            );
          })}
        </nav>
        <OfflineBanner snapshot={network} />
      </header>

      {confirmingSubmit && canAnswer && (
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
              <Button variant="ghost" onClick={() => setConfirmingSubmit(false)}>
                Keep working
              </Button>
              <Button onClick={submitNow}>Submit exam</Button>
            </div>
          </div>
        </div>
      )}

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4 px-4 py-6">
        {sealed ? (
          <Sealed sync={sync} answered={answeredCount} total={total} />
        ) : !local.ready ? (
          <Preparing sync={sync} />
        ) : (
          <>
            <h2 className="text-xl font-semibold tracking-tight">
              Section {section.position}: {section.title}
            </h2>

            {!section.questions && <SectionLoading download={local.download} hasKey={Boolean(local.keyed[section.id])} />}

            {section.questions?.map((q) => (
              <QuestionCard
                key={q.id}
                question={q}
                answer={answers[q.id]}
                confirmedUpTo={sync.confirmedUpTo}
                disabled={!canAnswer}
                onChoose={(optionId) => local.choose(q.id, optionId)}
                image={
                  q.image && (
                    <QuestionImage
                      image={q.image}
                      have={local.mediaOnDevice(q.image.id)}
                      offline={network?.mode === "offline"}
                      onVisible={local.focusMedia}
                    />
                  )
                }
              />
            ))}

            <div className="flex items-center justify-between gap-2 pt-2">
              <Button
                variant="outline"
                disabled={local.current === 1 || unlocking}
                onClick={() => goTo(local.current - 1)}
              >
                <ChevronLeft /> Previous section
              </Button>
              {isLastSection ? (
                <Button onClick={() => setConfirmingSubmit(true)}>Finish &amp; submit</Button>
              ) : (
                <Button disabled={unlocking} onClick={() => goTo(local.current + 1)}>
                  {unlocking ? <Loader2 className="animate-spin" /> : null}
                  Next section <ChevronRight />
                </Button>
              )}
            </div>
          </>
        )}
      </main>

      {debugOpen && <DebugPanel
          snapshot={network}
          sync={sync}
          prefetch={{ ...local.prefetch, last: local.lastPrefetch }}
          media={{ state: local.media, sectionHd: local.sectionHd }}
          onClose={() => setDebugOpen(false)}
        />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function QuestionCard({
  question,
  answer,
  confirmedUpTo,
  disabled,
  onChoose,
  image,
}: {
  question: ExamQuestion;
  answer: LocalAnswer | undefined;
  confirmedUpTo: number;
  disabled: boolean;
  onChoose: (optionId: string | null) => void;
  image?: React.ReactNode;
}) {
  const name = `q-${question.id}`;
  const selected = answer?.optionId ?? null;
  // seq 0 = came from the server's copy; otherwise synced once the server confirmed that event.
  const saved = !answer || answer.seq === 0 ? undefined : answer.seq <= confirmedUpTo ? "synced" : "device";

  return (
    <section aria-labelledby={`${name}-prompt`} className="flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-start justify-between gap-3">
        <p id={`${name}-prompt`} className="font-medium">
          <span className="text-muted-foreground">Q{question.position}.</span> {question.prompt}
        </p>
        <SaveIndicator state={saved} />
      </div>
      {image}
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

function SaveIndicator({ state }: { state: "device" | "synced" | undefined }) {
  if (!state) return null;
  const { icon, text } =
    state === "synced"
      ? { icon: <Check className="size-3.5" />, text: "Saved" }
      : { icon: <HardDrive className="size-3.5" />, text: "Saved on this device" };
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground" aria-live="polite">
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
