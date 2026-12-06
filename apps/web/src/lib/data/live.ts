import "server-only";
import type { AttemptStatus, DeviceMode } from "@unbreak/shared";
import { createAdminClient } from "@/lib/supabase/server";
import { dbNow } from "./lobby";

type Db = ReturnType<typeof createAdminClient>;

// The examiner's live view of an exam (step 10): one row per attempt, built
// from what the server has (status, sections, answers) plus each device's
// status report (mode, changes waiting on it, last contact).

/** No sync for this long while in progress: the device can't reach us (an idle one beats every 30 s). */
export const NO_CONTACT_MS = 45_000;

export type LiveRow = {
  attemptId: string;
  name: string;
  status: AttemptStatus;
  startedAt: string;
  deadlineAt: string;
  submittedAt: string | null;
  furthestSection: number;
  answered: number;
  lastSeenAt: string | null;
  deviceMode: DeviceMode | null;
  deviceModeSince: string | null;
  devicePending: number | null;
  hashMatches: boolean | null;
};

export type LiveExam = {
  exam: { id: string; title: string; startsAt: string | null; durationSeconds: number; sectionCount: number; questionCount: number };
  now: number;
  rows: LiveRow[];
};

export async function liveExam(examId: string, db: Db = createAdminClient()): Promise<LiveExam | null> {
  const [{ data: exam, error: examError }, { data: attempts, error }, now] = await Promise.all([
    db
      .from("exams")
      .select("id, title, starts_at, duration_seconds, sections(id, questions(count))")
      .eq("id", examId)
      .maybeSingle(),
    db
      .from("attempts")
      .select(
        "id, status, started_at, deadline_at, submitted_at, furthest_section, last_seen_at, device_mode, device_mode_since, device_pending, hash_matches, profiles(full_name)",
      )
      .eq("exam_id", examId)
      .order("started_at"),
    dbNow(db),
  ]);
  if (examError) throw examError;
  if (error) throw error;
  if (!exam) return null;

  const ids = attempts.map((a) => a.id);
  const answered = new Map<string, number>();
  if (ids.length) {
    const { data: answers, error: answersError } = await db
      .from("answers")
      .select("attempt_id")
      .in("attempt_id", ids)
      .not("selected_option_id", "is", null);
    if (answersError) throw answersError;
    for (const a of answers) answered.set(a.attempt_id, (answered.get(a.attempt_id) ?? 0) + 1);
  }

  return {
    exam: {
      id: exam.id,
      title: exam.title,
      startsAt: exam.starts_at,
      durationSeconds: exam.duration_seconds,
      sectionCount: exam.sections.length,
      questionCount: exam.sections.reduce((n, s) => n + (s.questions[0]?.count ?? 0), 0),
    },
    now,
    rows: attempts.map((a) => ({
      attemptId: a.id,
      name: a.profiles?.full_name || "Student",
      status: a.status,
      startedAt: a.started_at,
      deadlineAt: a.deadline_at,
      submittedAt: a.submitted_at,
      furthestSection: a.furthest_section,
      answered: answered.get(a.id) ?? 0,
      lastSeenAt: a.last_seen_at,
      deviceMode: a.device_mode as DeviceMode | null,
      deviceModeSince: a.device_mode_since,
      devicePending: a.device_pending,
      hashMatches: a.hash_matches,
    })),
  };
}

export type TimelineItem = {
  /** When it happened (server clock; for device-reported things, the device's estimate of it). */
  at: string;
  kind: "start" | "section" | "mode" | "sync" | "submit";
  text: string;
  detail?: string;
  /** Made on the device while it couldn't reach the server, delivered later. */
  delayed?: boolean;
  mode?: DeviceMode;
};

/** Things that arrived this long after they happened were made offline (or while the link was down). */
const DELAYED_MS = 10_000;
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const gap = (ms: number) => (ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);

/** One attempt's story, oldest first. */
export async function attemptTimeline(examId: string, attemptId: string, db: Db = createAdminClient()): Promise<TimelineItem[] | null> {
  const { data: attempt } = await db
    .from("attempts")
    .select("id, started_at, submitted_at, status, hash_matches")
    .eq("id", attemptId)
    .eq("exam_id", examId)
    .maybeSingle();
  if (!attempt) return null;

  const [sections, modes, syncs] = await Promise.all([
    db.from("section_log").select("position, kind, at, device_at").eq("attempt_id", attemptId),
    db.from("mode_log").select("mode, previous, reason, device_at, received_at").eq("attempt_id", attemptId),
    db.from("sync_log").select("first_seq, last_seq, events, made_from, made_to, mode, at").eq("attempt_id", attemptId),
  ]);
  for (const r of [sections, modes, syncs]) if (r.error) throw r.error;

  const items: TimelineItem[] = [{ at: attempt.started_at, kind: "start", text: "Started the exam" }];

  for (const s of sections.data ?? []) {
    if (s.kind === "key_prefetch") {
      items.push({ at: s.at, kind: "section", text: `Section ${s.position}'s key fetched ahead of time` });
    } else if (s.kind === "key_open") {
      items.push({ at: s.at, kind: "section", text: `Opened section ${s.position}` });
    } else {
      const late = s.device_at ? Date.parse(s.at) - Date.parse(s.device_at) : 0;
      items.push({
        at: s.device_at ?? s.at,
        kind: "section",
        text: `Opened section ${s.position} with the key already on the device`,
        detail: late > DELAYED_MS ? `reported ${gap(late)} later, at ${time(s.at)}` : undefined,
        delayed: late > DELAYED_MS,
      });
    }
  }

  for (const m of modes.data ?? []) {
    const late = Date.parse(m.received_at) - Date.parse(m.device_at);
    items.push({
      at: m.device_at,
      kind: "mode",
      mode: m.mode as DeviceMode,
      text: `Network: ${m.mode}`,
      detail: [m.reason, late > DELAYED_MS ? `reported ${gap(late)} later` : null].filter(Boolean).join(" · ") || undefined,
      delayed: late > DELAYED_MS,
    });
  }

  for (const s of syncs.data ?? []) {
    const oldest = s.made_from ? Date.parse(s.at) - Date.parse(s.made_from) : 0;
    const range = s.first_seq === s.last_seq ? `#${s.first_seq}` : `#${s.first_seq}–#${s.last_seq}`;
    items.push({
      at: s.at,
      kind: "sync",
      text: `${s.events} ${s.events === 1 ? "change" : "changes"} arrived (${range})`,
      detail:
        oldest > DELAYED_MS && s.made_from && s.made_to
          ? `made on the device ${time(s.made_from)}–${time(s.made_to)}, up to ${gap(oldest)} earlier`
          : s.mode && s.mode !== "normal"
            ? `sent in ${s.mode} mode`
            : undefined,
      delayed: oldest > DELAYED_MS,
    });
  }

  if (attempt.submitted_at) {
    items.push({
      at: attempt.submitted_at,
      kind: "submit",
      text: "Submitted",
      detail:
        attempt.hash_matches === null
          ? undefined
          : attempt.hash_matches
            ? "answer sheet matches the device's"
            : "answer sheet does NOT match the device's",
    });
  }

  return items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
