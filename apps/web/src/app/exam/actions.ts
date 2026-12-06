"use server";

import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { dbErrorCode, dbErrorMessage } from "@/lib/db-errors";
import { createAdminClient } from "@/lib/supabase/server";

type Fail = { ok: false; error: string; code: string | null };
const fail = (error: { message?: string } | null, fallback?: string): Fail => ({
  ok: false,
  error: fallback ?? dbErrorMessage(error),
  code: dbErrorCode(error),
});

const uuid = z.uuid();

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
