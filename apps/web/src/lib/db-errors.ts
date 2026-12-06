// Our SQL functions raise short codes (e.g. `raise exception 'ATTEMPT_CLOSED'`).
// Map them to messages a student/admin can act on.
const MESSAGES: Record<string, string> = {
  EXAM_NOT_AVAILABLE: "This exam isn't available right now.",
  ATTEMPT_NOT_FOUND: "That attempt doesn't exist.",
  ATTEMPT_CLOSED: "This attempt is closed: time is up or it was already submitted.",
  QUESTION_NOT_IN_EXAM: "That question isn't part of this exam.",
  INVALID_OPTION: "That option isn't valid for this question.",
  INVALID_SECTION: "That section doesn't exist.",
  SECTION_LOCKED: "Finish the current section first.",
  EXAM_NOT_STARTED: "This exam hasn't started yet.",
  EXAM_ENDED: "This exam has ended.",
  WRONG_DEVICE: "This attempt is open on another device.",
  SEQ_GAP: "Answers arrived out of order.",
  INVALID_EVENT: "The device sent an invalid change.",
  NOT_FOUND: "Not found.",
};

export type DbErrorCode = keyof typeof MESSAGES;

export function dbErrorCode(error: { message?: string } | null | undefined): string | null {
  if (!error?.message) return null;
  return Object.keys(MESSAGES).find((code) => error.message === code) ?? null;
}

export function dbErrorMessage(error: { message?: string } | null | undefined): string {
  const code = dbErrorCode(error);
  if (code) return MESSAGES[code];
  console.error("Unexpected database error:", error);
  return "Something went wrong. Please try again.";
}
