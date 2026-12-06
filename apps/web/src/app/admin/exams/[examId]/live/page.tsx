import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowDownToLine, CheckCircle2, Flag, Layers, Radio, Wifi } from "lucide-react";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { attemptTimeline, liveExam, NO_CONTACT_MS, type LiveRow, type TimelineItem } from "@/lib/data/live";
import { examWindow } from "@/lib/data/lobby";
import { formatDateTime, formatDuration } from "@/lib/format";
import { labEnabled } from "@/lib/lab/lab";
import { modeDot } from "@/lib/network/mode-ui";
import { cn } from "@/lib/utils";
import { LabPanel } from "./lab-panel";
import { LiveRefresher } from "./live-refresher";

// The examiner's live dashboard (step 10): who's in the exam, how each
// device's network is doing, what's still waiting on devices, and one
// student's timeline. Re-rendered from the server every 5 s.

const ago = (now: number, iso: string | null) => {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`;
};
const span = (now: number, iso: string | null) => (iso ? ago(now, iso).replace(" ago", "") : "");
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export default async function LivePage({ params, searchParams }: PageProps<"/admin/exams/[examId]/live">) {
  const { examId } = await params;
  if (!z.uuid().safeParse(examId).success) notFound();
  const live = await liveExam(examId);
  if (!live) notFound();
  const { exam, now, rows } = live;

  const student = (await searchParams).student;
  const selected = typeof student === "string" ? rows.find((r) => r.attemptId === student) : undefined;
  const timeline = selected ? await attemptTimeline(examId, selected.attemptId) : null;

  const inProgress = rows.filter((r) => r.status === "in_progress");
  const noContact = inProgress.filter((r) => !r.lastSeenAt || now - Date.parse(r.lastSeenAt) > NO_CONTACT_MS);
  const waiting = inProgress.reduce((n, r) => n + (r.devicePending ?? 0), 0);
  const window = examWindow(exam);

  return (
    <div className="flex flex-col gap-6">
      <LiveRefresher />
      <div className="flex items-center justify-between gap-3">
        <Link href={`/admin/exams/${examId}`} className="text-sm text-muted-foreground hover:text-foreground">
          ← Edit exam
        </Link>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Radio className="size-3.5 text-emerald-600" /> Live · updates every 5 s
        </span>
      </div>

      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{exam.title}</h1>
        <p className="text-sm text-muted-foreground">
          {window.startsAt ? `Starts ${formatDateTime(window.startsAt)} · ends ${formatDateTime(window.endsAt!)}` : "On demand"} ·{" "}
          {formatDuration(exam.durationSeconds)} · {exam.sectionCount} sections · {exam.questionCount} questions
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="In progress" value={inProgress.length} testId="tile-in-progress" />
        <Tile label="Submitted" value={rows.filter((r) => r.status === "submitted").length} testId="tile-submitted" />
        <Tile label="No contact" value={noContact.length} warn={noContact.length > 0} testId="tile-no-contact" />
        <Tile label="Changes waiting on devices" value={waiting} warn={waiting > 0} testId="tile-waiting" />
      </div>

      {labEnabled() && <LabPanel />}

      <Card>
        <CardHeader>
          <CardTitle>Students</CardTitle>
          <CardDescription>Network and waiting changes come from each device&apos;s last sync. Select a student for their timeline.</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nobody has started yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-3 font-medium">Student</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Network</th>
                  <th className="py-2 pr-3 font-medium">Waiting on device</th>
                  <th className="py-2 pr-3 font-medium">Section</th>
                  <th className="py-2 pr-3 font-medium">Answered</th>
                  <th className="py-2 font-medium">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <Row key={r.attemptId} r={r} now={now} examId={examId} exam={exam} selected={r.attemptId === selected?.attemptId} />
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {selected && timeline && (
        <Card data-testid="timeline">
          <CardHeader className="flex flex-row items-start justify-between gap-3">
            <div className="flex flex-col gap-1.5">
              <CardTitle>{selected.name}: timeline</CardTitle>
              <CardDescription>
                Device-reported times are the device&apos;s estimate of the server clock. Amber: made while the device couldn&apos;t reach
                the server, delivered later.
              </CardDescription>
            </div>
            <Link href={`/admin/exams/${examId}/live`} scroll={false} className="text-sm text-muted-foreground hover:text-foreground">
              Close
            </Link>
          </CardHeader>
          <CardContent>
            <ol className="flex flex-col">
              {timeline.map((item, i) => (
                <TimelineRow key={i} item={item} />
              ))}
            </ol>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Tile({ label, value, warn, testId }: { label: string; value: number; warn?: boolean; testId: string }) {
  return (
    <div className="rounded-xl border p-3" data-testid={testId}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("text-2xl font-semibold tabular-nums", warn && "text-amber-600")}>{value}</p>
    </div>
  );
}

function Row({
  r,
  now,
  examId,
  exam,
  selected,
}: {
  r: LiveRow;
  now: number;
  examId: string;
  exam: { sectionCount: number; questionCount: number };
  selected: boolean;
}) {
  const active = r.status === "in_progress";
  const silent = active && (!r.lastSeenAt || now - Date.parse(r.lastSeenAt) > NO_CONTACT_MS);
  return (
    <tr
      className={cn("border-b last:border-0", selected && "bg-muted/50")}
      data-testid="live-row"
      data-attempt={r.attemptId}
      data-mode={active ? (r.deviceMode ?? "") : ""}
      data-pending={active ? (r.devicePending ?? 0) : 0}
    >
      <td className="py-2 pr-3">
        <Link href={`/admin/exams/${examId}/live?student=${r.attemptId}`} scroll={false} className="font-medium hover:underline">
          {r.name}
        </Link>
      </td>
      <td className="py-2 pr-3">
        {r.status === "in_progress" ? (
          <Badge variant="outline">In progress</Badge>
        ) : r.status === "submitted" ? (
          <span className="flex items-center gap-1">
            <Badge>Submitted</Badge>
            {r.hashMatches === true && <CheckCircle2 className="size-4 text-emerald-600" aria-label="Answer sheet verified" />}
            {r.hashMatches === false && <AlertTriangle className="size-4 text-destructive" aria-label="Answer sheet mismatch" />}
          </span>
        ) : (
          <Badge variant="secondary">Time ran out</Badge>
        )}
      </td>
      <td className="py-2 pr-3">
        {!active ? (
          <span className="text-muted-foreground">–</span>
        ) : !r.deviceMode ? (
          <span className="text-muted-foreground">Not connected yet</span>
        ) : (
          <span className="flex flex-col">
            <span className="flex items-center gap-1.5">
              <span className={cn("size-2 rounded-full", modeDot(r.deviceMode))} />
              {r.deviceMode}
              {r.deviceModeSince && <span className="text-xs text-muted-foreground">for {span(now, r.deviceModeSince)}</span>}
            </span>
            {silent && <span className="text-xs text-amber-600">No contact for {span(now, r.lastSeenAt)}</span>}
          </span>
        )}
      </td>
      <td className="py-2 pr-3 tabular-nums">
        {active && r.devicePending ? (
          <span className="text-amber-600">{r.devicePending} on device</span>
        ) : (
          <span className="text-muted-foreground">{active ? "all sent" : "–"}</span>
        )}
      </td>
      <td className="py-2 pr-3 tabular-nums">
        {r.furthestSection}/{exam.sectionCount}
      </td>
      <td className="py-2 pr-3 tabular-nums">
        {r.answered}/{exam.questionCount}
      </td>
      <td className={cn("py-2 tabular-nums", silent ? "text-amber-600" : "text-muted-foreground")}>{ago(now, r.lastSeenAt)}</td>
    </tr>
  );
}

const ICONS: Record<TimelineItem["kind"], typeof Wifi> = {
  start: Flag,
  section: Layers,
  mode: Wifi,
  sync: ArrowDownToLine,
  submit: CheckCircle2,
};

function TimelineRow({ item }: { item: TimelineItem }) {
  const Icon = ICONS[item.kind];
  return (
    <li className={cn("flex gap-3 border-l py-1.5 pl-3", item.delayed && "border-l-amber-500")} data-kind={item.kind} data-delayed={item.delayed || undefined}>
      <span className="w-20 shrink-0 font-mono text-xs text-muted-foreground tabular-nums">{clock(item.at)}</span>
      {item.mode ? (
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", modeDot(item.mode))} />
      ) : (
        <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="flex flex-col text-sm">
        <span>{item.text}</span>
        {item.detail && <span className={cn("text-xs", item.delayed ? "text-amber-600" : "text-muted-foreground")}>{item.detail}</span>}
      </span>
    </li>
  );
}
