"use server";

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

export type ReachSectionResult = { ok: true; furthestSection: number; sections: ExamSection[] } | Fail;

/**
 * Move forward to a section: the server records it and hands back its questions.
 * Online-only until step 7 (encrypted lobby + key release).
 */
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

export type ClaimResult = { ok: true } | Fail;

/**
 * Move this attempt to the calling device (clientId). Anything the previous
 * device hadn't synced is lost; its next sync is refused with WRONG_DEVICE.
 */
export async function claimAttempt(attemptId: string, clientId: string): Promise<ClaimResult> {
  const student = await requireRole("student");
  if (!uuid.safeParse(attemptId).success || !uuid.safeParse(clientId).success) {
    return fail(null, "Invalid request.");
  }

  const { error } = await createAdminClient().rpc("claim_attempt", {
    p_attempt_id: attemptId,
    p_student_id: student.id,
    p_client_id: clientId,
  });
  return error ? fail(error) : { ok: true };
}
