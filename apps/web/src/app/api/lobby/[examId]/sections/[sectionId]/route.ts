import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { getExamTree } from "@/lib/data/exams";
import { dbNow, lobbyAccess, sealFor } from "@/lib/data/lobby";
import { createAdminClient } from "@/lib/supabase/server";

// One section's box: its questions encrypted with this student's key. The
// lobby downloads these ahead of the exam; the key comes later (POST /api/keys).
// Per student, so never cacheable by anyone in between.

const headers = { "Cache-Control": "private, no-store" };
const fail = (status: number, code: string, error: string) => Response.json({ ok: false, code, error }, { status, headers });

export async function GET(_request: Request, ctx: RouteContext<"/api/lobby/[examId]/sections/[sectionId]">) {
  const user = await getCurrentUser();
  if (!user || user.role !== "student") return fail(401, "UNAUTHORIZED", "Sign in again.");

  const { examId, sectionId } = await ctx.params;
  if (!z.uuid().safeParse(examId).success || !z.uuid().safeParse(sectionId).success) {
    return fail(400, "BAD_REQUEST", "Invalid request.");
  }

  const db = createAdminClient();
  const tree = await getExamTree(examId, db);
  if (!tree) return fail(404, "EXAM_NOT_AVAILABLE", "This exam isn't available.");
  const refusal = await lobbyAccess(db, tree, user.id);
  if (refusal) return fail(refusal.status, refusal.code, refusal.error);

  const box = await sealFor(user.id, tree, sectionId);
  if (!box) return fail(404, "SECTION_NOT_FOUND", "That section isn't part of this exam.");
  return Response.json({ ok: true, box, serverNow: new Date(await dbNow(db)).toISOString() }, { headers });
}
