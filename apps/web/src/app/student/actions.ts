"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { dbErrorMessage } from "@/lib/db-errors";
import { createAdminClient } from "@/lib/supabase/server";

export type StartResult = { ok: false; error: string };

/** Start (or resume) an attempt, then go to the exam page. */
export async function startAttempt(examId: string): Promise<StartResult> {
  const student = await requireRole("student");
  if (!z.uuid().safeParse(examId).success) return { ok: false, error: "Invalid exam." };

  const { data, error } = await createAdminClient().rpc("start_attempt", {
    p_exam_id: examId,
    p_student_id: student.id,
  });
  if (error) return { ok: false, error: dbErrorMessage(error) };

  redirect(`/exam/${data.id}`);
}
