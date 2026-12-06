import type { SectionBox } from "@/lib/crypto/section-box";
import { localDb, type LocalBox, type LocalKey } from "./db";

// Encrypted section boxes and released keys on this device (step 7).

export async function putBox(box: SectionBox, ownerId: string): Promise<LocalBox> {
  const db = await localDb();
  const local: LocalBox = { ...box, ownerId, downloadedAt: Date.now() };
  await db.put("sections", local);
  return local;
}

/** This student's boxes for an exam (another student's boxes on the same browser are useless to them). */
export async function getBoxes(examId: string, ownerId: string): Promise<LocalBox[]> {
  const db = await localDb();
  const boxes = await db.getAllFromIndex("sections", "by-exam", examId);
  return boxes.filter((b) => b.ownerId === ownerId);
}

export async function putKey(key: LocalKey) {
  const db = await localDb();
  await db.put("keys", key);
}

/** This student's released keys among these sections. */
export async function getKeys(sectionIds: string[], ownerId: string): Promise<LocalKey[]> {
  const db = await localDb();
  const keys = await Promise.all(sectionIds.map((id) => db.get("keys", id)));
  return keys.filter((k): k is LocalKey => k !== undefined && k.ownerId === ownerId);
}
