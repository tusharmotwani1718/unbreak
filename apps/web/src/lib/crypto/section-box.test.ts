import { describe, expect, test } from "bun:test";
import type { ExamQuestion } from "@unbreak/shared";
import { deriveSectionKey, openSection, sealSection, sectionVersion, toBase64, fromBase64 } from "./section-box";

const SECRET = "test-secret-not-for-production";
const ALICE = "11111111-1111-1111-1111-111111111111";
const BOB = "22222222-2222-2222-2222-222222222222";
const SECTION = "33333333-3333-3333-3333-333333333333";
const EXAM = "44444444-4444-4444-4444-444444444444";
const questions: ExamQuestion[] = [
  { id: "q1", position: 1, prompt: "What is 7 × 8?", options: [{ id: "a", text: "54" }, { id: "b", text: "56" }] },
  { id: "q2", position: 2, prompt: "Capital of France?", options: [{ id: "a", text: "Paris" }, { id: "b", text: "Lyon" }] },
];

async function boxFor(studentId: string) {
  const version = await sectionVersion("Quantitative", questions);
  const key = await deriveSectionKey(SECRET, studentId, SECTION);
  const box = await sealSection(
    key,
    { sectionId: SECTION, examId: EXAM, position: 1, title: "Quantitative", questionCount: 2, version },
    questions,
  );
  return { box, key: toBase64(key) };
}

describe("section boxes", () => {
  test("round trip: the student's key opens the student's box", async () => {
    const { box, key } = await boxFor(ALICE);
    expect(await openSection(box, key)).toEqual(questions);
  });

  test("the ciphertext doesn't contain the questions in readable form", async () => {
    const { box } = await boxFor(ALICE);
    expect(JSON.stringify(box)).not.toContain("7 × 8");
    expect(atob(box.ciphertext)).not.toContain("Paris");
  });

  test("keys are per student: Bob's key can't open Alice's box", async () => {
    const { box } = await boxFor(ALICE);
    const bobKey = toBase64(await deriveSectionKey(SECRET, BOB, SECTION));
    await expect(openSection(box, bobKey)).rejects.toThrow();
  });

  test("keys are deterministic for the same student and section", async () => {
    const a = await deriveSectionKey(SECRET, ALICE, SECTION);
    const b = await deriveSectionKey(SECRET, ALICE, SECTION);
    expect(toBase64(a)).toBe(toBase64(b));
    expect(a.length).toBe(32);
  });

  test("a tampered box fails instead of decrypting to garbage", async () => {
    const { box, key } = await boxFor(ALICE);
    const bytes = fromBase64(box.ciphertext);
    bytes[5] ^= 0xff;
    await expect(openSection({ ...box, ciphertext: toBase64(bytes) }, key)).rejects.toThrow();
  });

  test("a box can't be passed off as another section or version", async () => {
    const { box, key } = await boxFor(ALICE);
    await expect(openSection({ ...box, sectionId: "55555555-5555-5555-5555-555555555555" }, key)).rejects.toThrow();
    await expect(openSection({ ...box, version: "something-else" }, key)).rejects.toThrow();
  });

  test("the version changes when the content changes", async () => {
    const v1 = await sectionVersion("Quantitative", questions);
    const v2 = await sectionVersion("Quantitative", [{ ...questions[0], prompt: "What is 7 × 9?" }, questions[1]]);
    expect(v1).not.toBe(v2);
  });

  test("base64 survives large payloads (no call-stack overflow)", () => {
    const big = crypto.getRandomValues(new Uint8Array(200_000));
    expect(fromBase64(toBase64(big))).toEqual(big);
  });
});
