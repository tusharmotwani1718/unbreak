import type { ExamQuestion } from "@unbreak/shared";

// A "box" is one exam section's questions, encrypted for one student. The
// lobby downloads boxes before the exam; the server releases each box's key
// only when the student reaches that section.
//
// AES-256-GCM (Web Crypto): 32-byte key, fresh random 12-byte IV per box. GCM
// also authenticates: a modified box doesn't decrypt into garbage, it fails.
// The section's identity and content version are bound in as "additional
// data", so a box can't be passed off as a different section or version.
//
// Runs identically in the browser (decrypt) and on the server (encrypt).

export type SectionBox = {
  sectionId: string;
  examId: string;
  position: number;
  title: string;
  questionCount: number;
  /** Content version: changes when the admin edits the section. */
  version: string;
  /** Base64. */
  iv: string;
  /** Base64; GCM's authentication tag included. */
  ciphertext: string;
};

type BoxIdentity = Pick<SectionBox, "examId" | "sectionId" | "version">;

const encoder = new TextEncoder();

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // In chunks: spreading a big array into fromCharCode would overflow the call stack.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

const additionalData = (b: BoxIdentity) => encoder.encode(`unbreak-box-v1|${b.examId}|${b.sectionId}|${b.version}`);

/**
 * A student's key for a section: HMAC-SHA256(secret, student | section).
 * Deterministic, so no key table is needed, and different per student, so a
 * key one student shares can't open anyone else's boxes. Server-side only:
 * `secret` must never reach a browser.
 */
export async function deriveSectionKey(secret: string, studentId: string, sectionId: string) {
  const hmac = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const mac = await crypto.subtle.sign("HMAC", hmac, encoder.encode(`unbreak-section-key-v1|${studentId}|${sectionId}`));
  return new Uint8Array(mac);
}

/** Short content version of a section (changes whenever the admin edits it). */
export async function sectionVersion(title: string, questions: ExamQuestion[]): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify({ title, questions })));
  return toBase64(new Uint8Array(digest)).slice(0, 16);
}

export async function sealSection(
  keyBytes: Uint8Array<ArrayBuffer>,
  meta: Omit<SectionBox, "iv" | "ciphertext">,
  questions: ExamQuestion[],
): Promise<SectionBox> {
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: additionalData(meta) },
    key,
    encoder.encode(JSON.stringify(questions)),
  );
  return { ...meta, iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) };
}

/** Decrypt a box with its released key. Throws if the key is wrong or the box was tampered with. */
export async function openSection(box: SectionBox, keyBase64: string): Promise<ExamQuestion[]> {
  const key = await crypto.subtle.importKey("raw", fromBase64(keyBase64), "AES-GCM", false, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(box.iv), additionalData: additionalData(box) },
    key,
    fromBase64(box.ciphertext),
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as ExamQuestion[];
}
