import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { dbErrorCode } from "@/lib/db-errors";
import { getExamTree } from "@/lib/data/exams";
import { releaseKey } from "@/lib/data/lobby";
import { sectionVersion } from "@/lib/crypto/section-box";
import { createAdminClient } from "@/lib/supabase/server";

// Key release. reason "open": the student is opening section N now (it's
// recorded as reached). reason "prefetch" (step 8): ahead of time, because an
// outage is predicted or the section is nearly done; nothing is recorded as
// reached. Either way the database checks the attempt is open and N is at
// most one past the furthest section reached (release_key), and logs it;
// only then is this student's key for that section derived and sent.
// 32 bytes, not the questions: that's what keeps the exam start light.
// The reply carries the section's current content version, so a device
// holding an older box knows to download it again.

const body = z.object({
  attemptId: z.uuid(),
  position: z.int().positive(),
  reason: z.enum(["open", "prefetch"]).default("open"),
});
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, error: string) => Response.json({ ok: false, code, error }, { status, headers });

const STATUS: Record<string, number> = { ATTEMPT_NOT_FOUND: 404, ATTEMPT_CLOSED: 409, INVALID_SECTION: 400, SECTION_LOCKED: 403 };

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== "student") return fail(401, "UNAUTHORIZED", "Sign in again.");
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(400, "BAD_REQUEST", "Invalid request.");
  const { attemptId, position, reason } = parsed.data;

  const db = createAdminClient();
  const { data: furthest, error } = await db.rpc("release_key", {
    p_attempt_id: attemptId,
    p_student_id: user.id,
    p_position: position,
    p_reason: reason,
  });
  if (error) {
    const code = dbErrorCode(error);
    if (code && STATUS[code]) return fail(STATUS[code], code, error.message);
    console.error("release_key failed:", error);
    return fail(500, "SERVER_ERROR", "Couldn't open the section.");
  }

  const { data: attempt, error: attemptError } = await db.from("attempts").select("exam_id").eq("id", attemptId).single();
  if (attemptError) return fail(500, "SERVER_ERROR", "Couldn't open the section.");
  const tree = await getExamTree(attempt.exam_id, db);
  const section = tree?.sections.find((s) => s.position === position);
  if (!section) return fail(400, "INVALID_SECTION", "That section doesn't exist.");

  return Response.json(
    {
      ok: true,
      sectionId: section.id,
      position,
      key: await releaseKey(user.id, section.id),
      version: await sectionVersion(section.title, section.questions),
      furthestSection: furthest,
    },
    { headers },
  );
}
