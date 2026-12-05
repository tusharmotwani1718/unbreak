"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { ExamSection } from "@unbreak/shared";
import { requireRole } from "@/lib/auth";
import { dbErrorCode, dbErrorMessage } from "@/lib/db-errors";
import { getExamTree, toStudentSections } from "@/lib/data/exams";
import { createAdminClient } from "@/lib/supabase/server";

type Fail = { ok: false; error: string; code: string | null };
const fail = (error: { message?: string } | null, fallback?: string): Fail => ({
  ok: false,
  error: fallback ?? dbErrorMessage(error),
  code: dbErrorCode(error),
});

const uuid = z.uuid();

export type SaveAnswerResult = { ok: true } | Fail;

/** Save (optionId) or clear (null) the answer to one question. Online-only for now. */
export async function saveAnswer(
  attemptId: string,
  questionId: string,
  optionId: string | null,
): Promise<SaveAnswerResult> {
  const student = await requireRole("student");
  if (!uuid.safeParse(attemptId).success || !uuid.safeParse(questionId).success) {
    return fail(null, "Invalid request.");
  }
  if (optionId !== null && !/^[a-z]$/.test(optionId)) return fail(null, "Invalid option.");

  const { error } = await createAdminClient().rpc("save_answer", {
    p_attempt_id: attemptId,
    p_student_id: student.id,
    p_question_id: questionId,
    p_option_id: optionId,
  });
  return error ? fail(error) : { ok: true };
}

export type ReachSectionResult = { ok: true; furthestSection: number; sections: ExamSection[] } | Fail;

/** Move forward to a section: the server records it and hands back its questions. */
export async function reachSection(attemptId: string, position: number): Promise<ReachSectionResult> {
  const student = await requireRole("student");
  if (!uuid.safeParse(attemptId).success || !Number.isInteger(position)) return fail(null, "Invalid request.");

  const db = createAdminClient();
  const { data: furthest, error } = await db.rpc("reach_section", {
    p_attempt_id: attemptId,
    p_student_id: student.id,
    p_position: position,
  });
  if (error) return fail(error);

  const { data: attempt, error: attemptError } = await db
    .from("attempts")
    .select("exam_id")
    .eq("id", attemptId)
    .single();
  if (attemptError) return fail(attemptError);

  const tree = await getExamTree(attempt.exam_id, db);
  if (!tree) return fail(null, "Exam not found.");
  return { ok: true, furthestSection: furthest, sections: toStudentSections(tree, furthest) };
}

export type SubmitResult = { ok: true } | Fail;

export async function submitAttempt(attemptId: string): Promise<SubmitResult> {
  const student = await requireRole("student");
  if (!uuid.safeParse(attemptId).success) return fail(null, "Invalid request.");

  const { error } = await createAdminClient().rpc("submit_attempt", {
    p_attempt_id: attemptId,
    p_student_id: student.id,
  });
  // Either way the page should now show the closed state.
  refresh();
  return error ? fail(error) : { ok: true };
}
