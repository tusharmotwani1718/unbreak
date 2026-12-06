import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { removeQuestionImage, storeQuestionImage } from "@/lib/data/media";
import { MEDIA, NotAnImageError } from "@/lib/media/process";
import { createAdminClient } from "@/lib/supabase/server";

// Admin: set (POST, multipart: file + alt) or remove (DELETE) a question's
// image. A route rather than a server action because images are bigger than
// a server action's 1 MB body limit.

const fail = (status: number, error: string) => Response.json({ ok: false, error }, { status });
const alt = z.string().trim().max(500);

async function authorize(ctx: RouteContext<"/api/admin/questions/[questionId]/image">) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") return { refusal: fail(401, "Sign in as an admin.") } as const;
  const { questionId } = await ctx.params;
  if (!z.uuid().safeParse(questionId).success) return { refusal: fail(400, "Invalid question.") } as const;
  const db = createAdminClient();
  const { data } = await db.from("questions").select("id").eq("id", questionId).maybeSingle();
  if (!data) return { refusal: fail(404, "That question doesn't exist.") } as const;
  return { db, questionId } as const;
}

export async function POST(request: Request, ctx: RouteContext<"/api/admin/questions/[questionId]/image">) {
  const auth = await authorize(ctx);
  if ("refusal" in auth) return auth.refusal;

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) return fail(400, "Choose an image file.");
  if (file.size > MEDIA.maxUploadBytes) return fail(413, `Images can be at most ${MEDIA.maxUploadBytes / 1024 / 1024} MB.`);
  const description = alt.safeParse(form?.get("alt") ?? "");
  if (!description.success) return fail(400, "The image description can be at most 500 characters.");

  try {
    const image = await storeQuestionImage(auth.db, auth.questionId, Buffer.from(await file.arrayBuffer()), description.data);
    return Response.json({ ok: true, image });
  } catch (error) {
    if (error instanceof NotAnImageError) return fail(400, error.message);
    console.error("Image upload failed:", error);
    return fail(500, "Couldn't save the image.");
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/admin/questions/[questionId]/image">) {
  const auth = await authorize(ctx);
  if ("refusal" in auth) return auth.refusal;
  try {
    await removeQuestionImage(auth.db, auth.questionId);
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Image removal failed:", error);
    return fail(500, "Couldn't remove the image.");
  }
}
