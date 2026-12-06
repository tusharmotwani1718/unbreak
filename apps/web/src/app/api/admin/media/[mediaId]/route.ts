import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { openMedia } from "@/lib/crypto/media-box";
import { readMediaFile } from "@/lib/data/media";
import { createAdminClient } from "@/lib/supabase/server";

// Admin preview: an image decrypted on the server (?variant=low|high, default high).

const query = z.enum(["low", "high"]).catch("high");

export async function GET(request: Request, ctx: RouteContext<"/api/admin/media/[mediaId]">) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") return new Response("Sign in as an admin.", { status: 401 });
  const { mediaId } = await ctx.params;
  if (!z.uuid().safeParse(mediaId).success) return new Response("Invalid image.", { status: 400 });
  const variant = query.parse(new URL(request.url).searchParams.get("variant"));

  const db = createAdminClient();
  const { data: media } = await db.from("media").select("key").eq("id", mediaId).maybeSingle();
  const file = media ? await readMediaFile(db, mediaId, variant) : null;
  if (!media || !file) return new Response("Not found.", { status: 404 });

  const image = await openMedia(media.key, mediaId, variant, file);
  return new Response(image, {
    // A media id always means the same bytes (a replacement gets a new id).
    headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=86400, immutable" },
  });
}
