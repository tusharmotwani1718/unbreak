import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { AttemptStatus, ExamQuestion } from "@unbreak/shared";

// The device's own copy of the exam (IndexedDB). Every answer is written here
// first and synced to the server afterwards, so a change survives a dropped
// request, a refresh or a closed tab.

/** One attempt as the device knows it. */
export type LocalAttempt = {
  attemptId: string;
  examId: string;
  examTitle: string;
  startedAt: string;
  deadlineAt: string;
  graceSeconds: number;
  /**
   * Server clock minus device clock, measured the last time a fresh page came
   * from the server. Only used when there's no server to ask (a page reloaded
   * offline): then "now" is Date.now() + clockOffsetMs.
   */
  clockOffsetMs: number;
  /** Server time of that measurement; tells a fresh page from a stale cached one. */
  anchoredServerMs: number;
  furthestSection: number;
  currentSection: number;
  /** Number of the last event created on this device. */
  lastSeq: number;
  /** Highest event number the server has confirmed. */
  confirmedUpTo: number;
  /** A submit event exists: no more changes, even offline. */
  sealed: boolean;
  /** Last status the server reported. */
  serverStatus: AttemptStatus;
};

/** Current answer per question, for display. */
export type LocalAnswer = {
  attemptId: string;
  questionId: string;
  optionId: string | null;
  /** Event that set it; 0 when it came from the server's copy. */
  seq: number;
};

export type EventStatus = "pending" | "confirmed";

/** The outbox: every change, in order. */
export type LocalEvent = {
  attemptId: string;
  seq: number;
  status: EventStatus;
  /** Device clock, for the debug panel only; never trusted by the server. */
  createdAt: number;
} & (
  | { type: "answer"; questionId: string; optionId: string | null }
  | { type: "submit"; hash: string }
);

/** An unlocked section's questions (plain for now; encrypted from step 7). */
export type LocalSection = {
  sectionId: string;
  examId: string;
  position: number;
  title: string;
  questions: ExamQuestion[];
};

export interface UnbreakDB extends DBSchema {
  attempts: { key: string; value: LocalAttempt };
  answers: {
    key: [string, string]; // [attemptId, questionId]
    value: LocalAnswer;
    indexes: { "by-attempt": string };
  };
  events: {
    key: [string, number]; // [attemptId, seq]
    value: LocalEvent;
    // Records sharing an index key come back in primary-key order, so this
    // index yields an attempt's pending events already sorted by seq.
    indexes: { "by-status": [string, EventStatus] };
  };
  sections: {
    key: string; // sectionId
    value: LocalSection;
    indexes: { "by-exam": string };
  };
}

let dbPromise: Promise<IDBPDatabase<UnbreakDB>> | null = null;

export function localDb(): Promise<IDBPDatabase<UnbreakDB>> {
  dbPromise ??= openDB<UnbreakDB>("unbreak", 1, {
    upgrade(db) {
      db.createObjectStore("attempts", { keyPath: "attemptId" });

      const answers = db.createObjectStore("answers", { keyPath: ["attemptId", "questionId"] });
      answers.createIndex("by-attempt", "attemptId");

      const events = db.createObjectStore("events", { keyPath: ["attemptId", "seq"] });
      events.createIndex("by-status", ["attemptId", "status"]);

      const sections = db.createObjectStore("sections", { keyPath: "sectionId" });
      sections.createIndex("by-exam", "examId");
      // media: added with step 9.
    },
  });
  return dbPromise;
}

/** This browser's id, sent with every sync. The server binds an attempt to one. */
export function clientId(): string {
  const KEY = "unbreak:client-id";
  let id = localStorage.getItem(KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(KEY, id);
  }
  return id;
}
