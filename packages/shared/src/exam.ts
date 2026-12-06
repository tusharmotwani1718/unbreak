import type { QuestionOption } from "./index";

/**
 * A question's image (step 9). Its two encrypted files (low, high) are
 * downloaded separately; `key` opens them, which is why this whole object
 * only ever reaches a student inside an encrypted section box.
 */
export type QuestionImage = {
  id: string;
  width: number;
  height: number;
  alt: string;
  /** AES-256 key for both files, base64. */
  key: string;
};

/** A question as the student sees it (no answer key exists anywhere). */
export type ExamQuestion = {
  id: string;
  position: number;
  prompt: string;
  options: QuestionOption[];
  image?: QuestionImage;
};

/** Image sizes: low comes with the lobby, high is an upgrade during the exam. */
export type MediaVariant = "low" | "high";

/**
 * What the device may know about a section's images before the section is
 * opened: enough to download them (ids, sizes), nothing about what they show.
 */
export type SectionMedia = { id: string; lowBytes: number; highBytes: number };

/** The lobby opens this long before a scheduled exam's start (mirrors lobby_lead_seconds() in SQL). */
export const LOBBY_LEAD_SECONDS = 900;

/**
 * Every section is listed. The questions never come with the page: the
 * device decrypts them from its downloaded box once the section's key is
 * released (`questions` is filled in on the device).
 */
export type ExamSection = {
  id: string;
  position: number;
  title: string;
  questionCount: number;
  /** Content version (see the box); a downloaded box with another version is stale. */
  version: string;
  /** Its images' encrypted files, for downloading ahead (step 9). */
  media: SectionMedia[];
  questions?: ExamQuestion[];
};

/** Everything the exam page needs to run an in-progress attempt. */
export type AttemptView = {
  attemptId: string;
  examId: string;
  /** The student: boxes on the device are encrypted for them alone. */
  studentId: string;
  examTitle: string;
  startedAt: string;
  deadlineAt: string;
  /** Database clock at render time; the client timer is offset against it. */
  serverNow: string;
  graceSeconds: number;
  furthestSection: number;
  /** Highest event number the server has applied (see sync_events). */
  confirmedUpTo: number;
  sections: ExamSection[];
  /** questionId -> selected option id */
  answers: Record<string, string>;
};
