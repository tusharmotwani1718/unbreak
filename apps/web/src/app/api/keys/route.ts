import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { dbErrorCode } from "@/lib/db-errors";
import { getExamTree } from "@/lib/data/exams";
import { releaseKey } from "@/lib/data/lobby";
import { sectionVersion } from "@/lib/crypto/section-box";
import { createAdminClient } from "@/lib/supabase/server";

// Key release: "I'm opening section N". The database checks the attempt is
// open and N is at most the next section (reach_section), and records it as
// reached; only then is this student's key for that section derived and sent.
// 32 bytes, not the questions: that's what keeps the exam start light.
// The reply carries the section's current content version, so a device
// holding an older box knows to download it again.

const body = z.object({ attemptId: z.uuid(), position: z.int().positive() });
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, error: string) => Response.json({ ok: false, code, error }, { status, headers });

const STATUS: Record<string, number> = { ATTEMPT_NOT_FOUND: 404, ATTEMPT_CLOSED: 409, INVALID_SECTION: 400, SECTION_LOCKED: 403 };

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== "student") return fail(401, "UNAUTHORIZED", "Sign in again.");
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(400, "BAD_REQUEST", "Invalid request.");
  const { attemptId, position } = parsed.data;

  const db = createAdminClient();
  const { data: furthest, error } = await db.rpc("reach_section", {
    p_attempt_id: attemptId,
    p_student_id: user.id,
    p_position: position,
  });
  if (error) {
    const code = dbErrorCode(error);
    if (code && STATUS[code]) return fail(STATUS[code], code, error.message);
    console.error("reach_section failed:", error);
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
