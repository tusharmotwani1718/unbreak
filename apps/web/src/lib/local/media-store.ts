import type { MediaVariant } from "@unbreak/shared";
import { localDb, type LocalMedia } from "./db";

// Question images on this device (step 9), encrypted as downloaded.

export async function putMedia(media: Omit<LocalMedia, "downloadedAt">) {
  const db = await localDb();
  await db.put("media", { ...media, downloadedAt: Date.now() });
}

export async function getMedia(mediaId: string, variant: MediaVariant): Promise<LocalMedia | undefined> {
  const db = await localDb();
  return db.get("media", [mediaId, variant]);
}

/** Which image files of this exam are on the device ("<mediaId>:<variant>"), without loading their bytes. */
export async function storedMedia(examId: string): Promise<Set<string>> {
  const db = await localDb();
  const keys = await db.getAllKeysFromIndex("media", "by-exam", examId);
  return new Set(keys.map(([id, variant]) => mediaKey(id, variant)));
}

export const mediaKey = (mediaId: string, variant: MediaVariant) => `${mediaId}:${variant}`;
