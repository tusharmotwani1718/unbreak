import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { AttemptStatus, MediaVariant } from "@unbreak/shared";
import type { SectionBox } from "@/lib/crypto/section-box";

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
   * Server clock minus device clock, re-measured on every successful sync.
   * A page opens with "now" = Date.now() + clockOffsetMs (its HTML may be an
   * old cached copy, so the serverNow inside it can't be trusted), and the
   * first sync then corrects it against the live server clock.
   */
  clockOffsetMs: number;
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
  /**
   * Exam navigation, on this device only (never synced, never graded):
   * questions shown at least once, questions marked for review, and the
   * question on screen (restored after a reload).
   */
  visited?: string[];
  marked?: string[];
  currentQuestion?: string | null;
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
  | { type: "open_section"; position: number; openedAt: string }
  | { type: "submit"; hash: string }
);

/**
 * A downloaded section: its questions encrypted for one student (step 7).
 * Never stored decrypted; decrypted in memory once its key is released.
 */
export type LocalBox = SectionBox & {
  /** The student it's encrypted for: another student on this browser can't use it. */
  ownerId: string;
  downloadedAt: number;
};

/** A released section key (base64). Kept apart from the boxes: a box can arrive before or after its key. */
export type LocalKey = {
  sectionId: string;
  ownerId: string;
  key: string;
  /** Content version the server reported with the key; a box with another version is stale. */
  version: string;
};

/**
 * One size of one question image, as downloaded: still encrypted (step 9).
 * Opened in memory with the key from the section box, only to display it.
 * The same file for every student, so no owner.
 */
export type LocalMedia = {
  mediaId: string;
  variant: MediaVariant;
  examId: string;
  sectionId: string;
  data: ArrayBuffer;
  downloadedAt: number;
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
    value: LocalBox;
    indexes: { "by-exam": string };
  };
  keys: {
    key: string; // sectionId
    value: LocalKey;
  };
  media: {
    key: [string, MediaVariant]; // [mediaId, variant]
    value: LocalMedia;
    indexes: { "by-section": string; "by-exam": string };
  };
}

let dbPromise: Promise<IDBPDatabase<UnbreakDB>> | null = null;

export function localDb(): Promise<IDBPDatabase<UnbreakDB>> {
  dbPromise ??= openDB<UnbreakDB>("unbreak", 3, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore("attempts", { keyPath: "attemptId" });

        const answers = db.createObjectStore("answers", { keyPath: ["attemptId", "questionId"] });
        answers.createIndex("by-attempt", "attemptId");

        const events = db.createObjectStore("events", { keyPath: ["attemptId", "seq"] });
        events.createIndex("by-status", ["attemptId", "status"]);
      }
      if (oldVersion < 2) {
        // v1 kept unlocked sections in plain text; v2 keeps encrypted boxes. Start that store over.
        if (db.objectStoreNames.contains("sections")) db.deleteObjectStore("sections");
        const sections = db.createObjectStore("sections", { keyPath: "sectionId" });
        sections.createIndex("by-exam", "examId");
        db.createObjectStore("keys", { keyPath: "sectionId" });
      }
      if (oldVersion < 3) {
        const media = db.createObjectStore("media", { keyPath: ["mediaId", "variant"] });
        media.createIndex("by-section", "sectionId");
        media.createIndex("by-exam", "examId");
      }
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
