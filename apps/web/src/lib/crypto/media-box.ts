import type { MediaVariant } from "@unbreak/shared";
import { fromBase64, toBase64 } from "./section-box";

// Image files, encrypted (step 9). "A box inside a box":
//
//   - each image gets its own random AES-256 key at upload, and both of its
//     files (low, high) are encrypted with it once, on the server
//   - that key is written into the question, inside the section box, which
//     is encrypted per student (section-box.ts)
//
// So an image opens only after its section's key arrives, and every student
// downloads the very same encrypted file (no per-student work at exam time).
//
// File layout: 12-byte IV, then the AES-GCM ciphertext (tag included). Binary,
// not base64: images are big enough for the 33% to matter. The image id and
// size are bound in as additional data, so files can't be swapped around.

const IV_BYTES = 12;
const encoder = new TextEncoder();
const additionalData = (mediaId: string, variant: MediaVariant) => encoder.encode(`unbreak-media-v1|${mediaId}|${variant}`);

/** A fresh random key for a new image, base64. Server side, at upload. */
export function newMediaKey(): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(32)));
}

async function importKey(keyBase64: string, use: "encrypt" | "decrypt") {
  return crypto.subtle.importKey("raw", fromBase64(keyBase64), "AES-GCM", false, [use]);
}

export async function sealMedia(
  keyBase64: string,
  mediaId: string,
  variant: MediaVariant,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: additionalData(mediaId, variant) },
    await importKey(keyBase64, "encrypt"),
    bytes,
  );
  const out = new Uint8Array(IV_BYTES + ciphertext.byteLength);
  out.set(iv);
  out.set(new Uint8Array(ciphertext), IV_BYTES);
  return out;
}

/** Decrypt an image file. Throws if the key is wrong or the file was modified or swapped. */
export async function openMedia(
  keyBase64: string,
  mediaId: string,
  variant: MediaVariant,
  sealed: ArrayBuffer,
): Promise<ArrayBuffer> {
  if (sealed.byteLength <= IV_BYTES) throw new Error("Image file is too short.");
  return crypto.subtle.decrypt(
    { name: "AES-GCM", iv: new Uint8Array(sealed, 0, IV_BYTES), additionalData: additionalData(mediaId, variant) },
    await importKey(keyBase64, "decrypt"),
    new Uint8Array(sealed, IV_BYTES),
  );
}
