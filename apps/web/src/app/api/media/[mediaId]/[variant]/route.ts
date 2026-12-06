import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { lobbyAccess } from "@/lib/data/lobby";
import { readMediaFile } from "@/lib/data/media";
import { createAdminClient } from "@/lib/supabase/server";

// One image file, still encrypted (step 9). Who may download what:
//   low    anyone allowed into the exam's lobby (the same rule as the boxes):
//          every section's small images come with the lobby
//   high   only for sections this student has reached (furthest_section),
//          during an attempt in progress: the sharp versions are an upgrade
//          for the section they're in
// The files are identical for every student and useless without the image's
// key (inside the section box), so this route only checks access and streams.
// Through our own origin, not straight from Storage, so the network monitor
// measures these downloads and Toxiproxy can shape them.

const params = z.object({ mediaId: z.uuid(), variant: z.enum(["low", "high"]) });
const fail = (status: number, code: string, error: string) =>
  Response.json({ ok: false, code, error }, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(_request: Request, ctx: RouteContext<"/api/media/[mediaId]/[variant]">) {
  const user = await getCurrentUser();
  if (!user || user.role !== "student") return fail(401, "UNAUTHORIZED", "Sign in again.");
  const parsed = params.safeParse(await ctx.params);
  if (!parsed.success) return fail(400, "BAD_REQUEST", "Invalid request.");
  const { mediaId, variant } = parsed.data;

  const db = createAdminClient();
  const { data: media, error } = await db
    .from("media")
    .select("id, questions!inner(sections!inner(position, exams!inner(id, published, starts_at, duration_seconds)))")
    .eq("id", mediaId)
    .maybeSingle();
  if (error) {
    console.error("media lookup failed:", error);
    return fail(500, "SERVER_ERROR", "Couldn't load the image.");
  }
  if (!media) return fail(404, "MEDIA_NOT_FOUND", "That image doesn't exist (it may have been replaced).");
  const section = media.questions.sections;
  const exam = section.exams;

  if (variant === "low") {
    const refusal = await lobbyAccess(
      db,
      { id: exam.id, published: exam.published, startsAt: exam.starts_at, durationSeconds: exam.duration_seconds },
      user.id,
    );
    if (refusal) return fail(refusal.status, refusal.code, refusal.error);
  } else {
    const { data: attempt, error: attemptError } = await db
      .from("attempts")
      .select("furthest_section")
      .eq("exam_id", exam.id)
      .eq("student_id", user.id)
      .eq("status", "in_progress")
      .maybeSingle();
    if (attemptError) return fail(500, "SERVER_ERROR", "Couldn't load the image.");
    if (!attempt) return fail(403, "NO_ATTEMPT", "No exam in progress.");
    if (attempt.furthest_section < section.position) {
      return fail(403, "SECTION_LOCKED", "High-resolution images come once you reach their section.");
    }
  }

  const file = await readMediaFile(db, mediaId, variant);
  if (!file) return fail(404, "MEDIA_NOT_FOUND", "That image's file is missing.");
  return new Response(file, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(file.byteLength),
      // The device keeps its own copy (IndexedDB); a second one in the HTTP cache would only waste space.
      "Cache-Control": "private, no-store",
    },
  });
}
