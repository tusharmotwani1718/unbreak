/**
 * SHA-256 of an answer sheet, as hex. Must produce exactly what the database's
 * answer_sheet_hash() does: one "questionId:optionId" line per answered
 * question, sorted by question id in byte order, joined by "\n".
 * (JS's default sort compares UTF-16 code units, which for these ASCII ids is
 * the same as Postgres' collate "C".)
 */
export async function answerSheetHash(answers: Iterable<{ questionId: string; optionId: string | null }>) {
  const lines = [...answers]
    .filter((a) => a.optionId !== null)
    .map((a) => `${a.questionId}:${a.optionId}`)
    .sort();
  const bytes = new TextEncoder().encode(lines.join("\n"));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
