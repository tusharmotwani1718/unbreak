import type { QuestionOption } from "./index";

/** A question as the student sees it (no answer key exists anywhere). */
export type ExamQuestion = {
  id: string;
  position: number;
  prompt: string;
  options: QuestionOption[];
};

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
