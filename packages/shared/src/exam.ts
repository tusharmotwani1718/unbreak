import type { QuestionOption } from "./index";

/** A question as the student sees it (no answer key exists anywhere). */
export type ExamQuestion = {
  id: string;
  position: number;
  prompt: string;
  options: QuestionOption[];
};

/** Every section is listed; `questions` is only present once it's unlocked. */
export type ExamSection = {
  id: string;
  position: number;
  title: string;
  questionCount: number;
  questions?: ExamQuestion[];
};

/** Everything the exam page needs to run an in-progress attempt. */
export type AttemptView = {
  attemptId: string;
  examId: string;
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
