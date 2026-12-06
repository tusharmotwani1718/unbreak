import "server-only";
import type { AttemptStatus, AttemptView } from "@unbreak/shared";
import { createAdminClient } from "@/lib/supabase/server";
import { getExamTree } from "./exams";
import { studentSections } from "./lobby";

export type AttemptRow = {
  id: string;
  examId: string;
  status: AttemptStatus;
  startedAt: string;
  deadlineAt: string;
  submittedAt: string | null;
  furthestSection: number;
  confirmedUpTo: number;
  /** Did the device's final answer-sheet hash match the server's? Null until submitted. */
  hashMatches: boolean | null;
};

function toRow(a: {
  id: string;
  exam_id: string;
  status: AttemptStatus;
  started_at: string;
  deadline_at: string;
  submitted_at: string | null;
  furthest_section: number;
  confirmed_up_to: number;
  hash_matches: boolean | null;
}): AttemptRow {
  return {
    id: a.id,
    examId: a.exam_id,
    status: a.status,
    startedAt: a.started_at,
    deadlineAt: a.deadline_at,
    submittedAt: a.submitted_at,
    furthestSection: a.furthest_section,
    confirmedUpTo: a.confirmed_up_to,
    hashMatches: a.hash_matches,
  };
}

const ATTEMPT_COLUMNS =
  "id, exam_id, status, started_at, deadline_at, submitted_at, furthest_section, confirmed_up_to, hash_matches";

/** All of a student's attempts (overdue ones are expired first). */
export async function listStudentAttempts(studentId: string): Promise<AttemptRow[]> {
  const db = createAdminClient();
  await db.rpc("expire_due_attempts", { p_student_id: studentId });
  const { data, error } = await db
    .from("attempts")
    .select(ATTEMPT_COLUMNS)
    .eq("student_id", studentId)
    .order("started_at", { ascending: false });
  if (error) throw error;
  return data.map(toRow);
}

export type AttemptPage =
  | { kind: "not_found" }
  | { kind: "closed"; attempt: AttemptRow; examTitle: string; answered: number; total: number }
  | { kind: "running"; view: AttemptView };

/** Everything the exam page needs, scoped to the student who owns the attempt. */
export async function getAttemptPage(attemptId: string, studentId: string): Promise<AttemptPage> {
  const db = createAdminClient();
  await db.rpc("expire_due_attempts", { p_student_id: studentId });

  const { data: attempt, error } = await db
    .from("attempts")
    .select(ATTEMPT_COLUMNS)
    .eq("id", attemptId)
    .eq("student_id", studentId)
    .maybeSingle();
  if (error) throw error;
  if (!attempt) return { kind: "not_found" };

  const [tree, answersRes, nowRes, graceRes] = await Promise.all([
    getExamTree(attempt.exam_id, db),
    db.from("answers").select("question_id, selected_option_id").eq("attempt_id", attemptId),
    db.rpc("server_now"),
    db.rpc("attempt_grace_seconds"),
  ]);
  if (!tree) return { kind: "not_found" };
  if (answersRes.error) throw answersRes.error;
  if (nowRes.error) throw nowRes.error;
  if (graceRes.error) throw graceRes.error;

  const answers: Record<string, string> = {};
  for (const a of answersRes.data) {
    if (a.selected_option_id) answers[a.question_id] = a.selected_option_id;
  }
  const row = toRow(attempt);

  if (row.status !== "in_progress") {
    return {
      kind: "closed",
      attempt: row,
      examTitle: tree.title,
      answered: Object.keys(answers).length,
      total: tree.sections.reduce((n, s) => n + s.questions.length, 0),
    };
  }

  return {
    kind: "running",
    view: {
      attemptId: row.id,
      examId: row.examId,
      studentId,
      examTitle: tree.title,
      startedAt: row.startedAt,
      deadlineAt: row.deadlineAt,
      serverNow: nowRes.data,
      graceSeconds: graceRes.data,
      furthestSection: row.furthestSection,
      confirmedUpTo: row.confirmedUpTo,
      // No questions here: the device decrypts them from its boxes once keys are released.
      sections: await studentSections(tree),
      answers,
    },
  };
}
