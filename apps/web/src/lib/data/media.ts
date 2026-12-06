import "server-only";
import type { MediaVariant } from "@unbreak/shared";
import { prepareImage } from "@/lib/media/prepare";
import { createAdminClient } from "@/lib/supabase/server";

type Db = ReturnType<typeof createAdminClient>;

// Question images in storage (step 9). Files live in the private "exam-media"
// bucket, encrypted, at <mediaId>/<variant>.bin. Only the server touches the
// bucket; students download through /api/media, which checks access.

export const MEDIA_BUCKET = "exam-media";
const VARIANTS: MediaVariant[] = ["low", "high"];

export const mediaPath = (mediaId: string, variant: MediaVariant) => `${mediaId}/${variant}.bin`;

/** Delete images' files (their rows go with their questions). Best effort: an orphaned file is harmless, it's encrypted. */
export async function removeMediaFiles(db: Db, mediaIds: string[]) {
  if (mediaIds.length === 0) return;
  const { error } = await db.storage.from(MEDIA_BUCKET).remove(mediaIds.flatMap((id) => VARIANTS.map((v) => mediaPath(id, v))));
  if (error) console.error("Couldn't delete image files:", error);
}

/** Image ids under an exam, a section or a question (collect them before deleting those). */
export async function mediaIdsUnder(
  db: Db,
  scope: { examId: string } | { sectionId: string } | { questionId: string },
): Promise<string[]> {
  const query = db.from("media").select("id, questions!inner(id, section_id, sections!inner(exam_id))");
  const filtered =
    "examId" in scope
      ? query.eq("questions.sections.exam_id", scope.examId)
      : "sectionId" in scope
        ? query.eq("questions.section_id", scope.sectionId)
        : query.eq("question_id", scope.questionId);
  const { data, error } = await filtered;
  if (error) throw error;
  return data.map((m) => m.id);
}

/**
 * Give a question a new image (replacing any old one): make both sizes,
 * encrypt each with a fresh key, upload, then record it. The new image gets a
 * new id, so devices holding the old files simply never ask for them again.
 */
export async function storeQuestionImage(db: Db, questionId: string, file: Buffer, alt: string) {
  const { id, key, width, height, sealed } = await prepareImage(file);

  for (const variant of VARIANTS) {
    const { error } = await db.storage
      .from(MEDIA_BUCKET)
      .upload(mediaPath(id, variant), sealed[variant], { contentType: "application/octet-stream", upsert: false });
    if (error) {
      await removeMediaFiles(db, [id]);
      throw error;
    }
  }

  // One statement swaps the row (and its id): the question is never left without an image.
  const previous = await mediaIdsUnder(db, { questionId });
  const { error } = await db.from("media").upsert(
    {
      id,
      question_id: questionId,
      width,
      height,
      low_bytes: sealed.low.byteLength,
      high_bytes: sealed.high.byteLength,
      alt,
      key,
    },
    { onConflict: "question_id" },
  );
  if (error) {
    await removeMediaFiles(db, [id]);
    throw error;
  }
  await removeMediaFiles(db, previous);
  return { id, width, height, lowBytes: sealed.low.byteLength, highBytes: sealed.high.byteLength };
}

export async function removeQuestionImage(db: Db, questionId: string) {
  const ids = await mediaIdsUnder(db, { questionId });
  if (ids.length === 0) return;
  const { error } = await db.from("media").delete().in("id", ids);
  if (error) throw error;
  await removeMediaFiles(db, ids);
}

/** An image file as stored (still encrypted). Null if it isn't there. */
export async function readMediaFile(db: Db, mediaId: string, variant: MediaVariant): Promise<ArrayBuffer | null> {
  const { data, error } = await db.storage.from(MEDIA_BUCKET).download(mediaPath(mediaId, variant));
  if (error || !data) return null;
  return data.arrayBuffer();
}
