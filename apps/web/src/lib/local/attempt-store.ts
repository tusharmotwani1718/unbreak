import type { AttemptStatus, AttemptView } from "@unbreak/shared";
import { answerSheetHash } from "./hash";
import type { IDBPTransaction } from "idb";
import {
  localDb,
  type LocalAnswer,
  type LocalAttempt,
  type LocalEvent,
  type UnbreakDB,
} from "./db";

// Every write that creates an event runs in ONE readwrite transaction over
// attempts + answers + events: read lastSeq, add the event, update the answer,
// bump lastSeq. IndexedDB transactions are atomic and serialized across tabs,
// so two tabs can never hand out the same event number.
//
// Gotcha: a transaction commits as soon as the code awaits something that
// isn't an IndexedDB request (fetch, crypto, a timer...). Keep those outside.

export class SealedError extends Error {
  constructor() {
    super("This attempt is sealed on this device.");
  }
}

export type OpenedAttempt = {
  attempt: LocalAttempt;
  answers: LocalAnswer[];
  /** No usable local copy existed: this device started from the server's copy. */
  fresh: boolean;
  /**
   * Best guess at the server clock right now, to start the timer with. A new
   * device uses the page's serverNow (it just came from the server); otherwise
   * the stored offset is used, because the page may be an old cached copy.
   * The first sync corrects it either way.
   */
  serverNowMs: number;
};

/** Load this attempt from IndexedDB, creating or refreshing it from the server's view. */
export async function openAttempt(view: AttemptView): Promise<OpenedAttempt> {
  const db = await localDb();
  const viewServerMs = Date.parse(view.serverNow);
  const deviceNow = Date.now();

  const tx = db.transaction(["attempts", "answers", "events", "sections"], "readwrite");
  const attempts = tx.objectStore("attempts");
  const answers = tx.objectStore("answers");
  const events = tx.objectStore("events");

  let attempt = await attempts.get(view.attemptId);

  // The server has applied more events than this device ever made: another
  // device worked on the attempt since. The local copy is stale; start over.
  if (attempt && view.confirmedUpTo > attempt.lastSeq) {
    await clearAttemptRows(tx, view.attemptId);
    attempt = undefined;
  }

  const fresh = !attempt;
  if (!attempt) {
    attempt = {
      attemptId: view.attemptId,
      examId: view.examId,
      examTitle: view.examTitle,
      startedAt: view.startedAt,
      deadlineAt: view.deadlineAt,
      graceSeconds: view.graceSeconds,
      clockOffsetMs: viewServerMs - deviceNow,
      furthestSection: view.furthestSection,
      currentSection: view.furthestSection,
      lastSeq: view.confirmedUpTo,
      confirmedUpTo: view.confirmedUpTo,
      sealed: false,
      serverStatus: "in_progress",
    };
    for (const [questionId, optionId] of Object.entries(view.answers)) {
      await answers.put({ attemptId: view.attemptId, questionId, optionId, seq: 0 });
    }
  } else {
    // The page may be fresh or an old cached copy, so only merge in what can
    // only grow: unlocked sections and the server's confirmations.
    attempt.furthestSection = Math.max(attempt.furthestSection, view.furthestSection);
    // The server may have applied events whose replies never arrived.
    if (view.confirmedUpTo > attempt.confirmedUpTo) {
      attempt.confirmedUpTo = view.confirmedUpTo;
      for (const e of await events.index("by-status").getAll([view.attemptId, "pending"])) {
        if (e.seq <= view.confirmedUpTo) await events.put({ ...e, status: "confirmed" });
      }
    }
    // Local answers stay as they are: they include changes not yet synced.
  }
  await attempts.put(attempt);


  const result: OpenedAttempt = {
    attempt,
    answers: await answers.index("by-attempt").getAll(view.attemptId),
    fresh,
    serverNowMs: fresh ? viewServerMs : deviceNow + attempt.clockOffsetMs,
  };
  await tx.done;
  return result;
}

type FullTx = IDBPTransaction<UnbreakDB, ("attempts" | "answers" | "events" | "sections")[], "readwrite">;

/** Delete an attempt's answers and events (inside the caller's transaction). */
async function clearAttemptRows(tx: FullTx, attemptId: string) {
  const answers = tx.objectStore("answers");
  const events = tx.objectStore("events");
  for (const key of await answers.index("by-attempt").getAllKeys(attemptId)) await answers.delete(key);
  await events.delete(IDBKeyRange.bound([attemptId, 0], [attemptId, Infinity]));
}

/** Record an answer change (optionId null clears it). Returns the new local answer. */
export async function recordAnswer(
  attemptId: string,
  questionId: string,
  optionId: string | null,
): Promise<LocalAnswer> {
  const db = await localDb();
  const tx = db.transaction(["attempts", "answers", "events"], "readwrite");
  const attempt = await tx.objectStore("attempts").get(attemptId);
  if (!attempt) throw new Error("This attempt isn't on this device.");
  if (attempt.sealed) {
    tx.abort();
    throw new SealedError();
  }

  const seq = attempt.lastSeq + 1;
  const answer: LocalAnswer = { attemptId, questionId, optionId, seq };
  const event: LocalEvent = {
    attemptId,
    seq,
    status: "pending",
    createdAt: Date.now(),
    type: "answer",
    questionId,
    optionId,
  };
  await Promise.all([
    tx.objectStore("events").add(event),
    tx.objectStore("answers").put(answer),
    tx.objectStore("attempts").put({ ...attempt, lastSeq: seq }),
    tx.done,
  ]);
  return answer;
}

/**
 * The student opened a section whose key was prefetched: record it in the
 * outbox (works offline) and move furthest/current on this device. The
 * server moves its furthest_section when the event syncs.
 */
export async function recordOpenSection(attemptId: string, position: number): Promise<void> {
  const db = await localDb();
  const tx = db.transaction(["attempts", "events"], "readwrite");
  const attempt = await tx.objectStore("attempts").get(attemptId);
  if (!attempt) throw new Error("This attempt isn't on this device.");
  if (attempt.sealed) {
    tx.abort();
    throw new SealedError();
  }
  const seq = attempt.lastSeq + 1;
  await Promise.all([
    tx.objectStore("events").add({
      attemptId,
      seq,
      status: "pending",
      createdAt: Date.now(),
      type: "open_section",
      position,
      openedAt: new Date().toISOString(),
    }),
    tx.objectStore("attempts").put({
      ...attempt,
      lastSeq: seq,
      furthestSection: Math.max(attempt.furthestSection, position),
      currentSection: position,
    }),
    tx.done,
  ]);
}

/** When this attempt's answers were given (device clock), oldest first: the student's pace. */
export async function answerTimes(attemptId: string): Promise<number[]> {
  const db = await localDb();
  const events = await db.getAll("events", IDBKeyRange.bound([attemptId, 0], [attemptId, Infinity]));
  return events.filter((e) => e.type === "answer").map((e) => e.createdAt);
}

/**
 * Seal the attempt: add the submit event, carrying the hash of the answer
 * sheet as it stands. After this, recordAnswer refuses. Safe to call twice.
 */
export async function recordSubmit(attemptId: string): Promise<void> {
  const db = await localDb();
  for (;;) {
    // 1. Read the sheet and hash it (crypto is async: outside any write tx).
    const read = db.transaction(["attempts", "answers"]);
    const before = await read.objectStore("attempts").get(attemptId);
    const sheet = await read.objectStore("answers").index("by-attempt").getAll(attemptId);
    await read.done;
    if (!before) throw new Error("This attempt isn't on this device.");
    if (before.sealed) return;
    const hash = await answerSheetHash(sheet);

    // 2. Write the submit event, unless an answer slipped in since step 1.
    const tx = db.transaction(["attempts", "events"], "readwrite");
    const attempt = await tx.objectStore("attempts").get(attemptId);
    if (!attempt || attempt.sealed || attempt.lastSeq !== before.lastSeq) {
      await tx.done;
      if (attempt && !attempt.sealed) continue; // hash the newer sheet
      return;
    }
    const seq = attempt.lastSeq + 1;
    await Promise.all([
      tx.objectStore("events").add({ attemptId, seq, status: "pending", createdAt: Date.now(), type: "submit", hash }),
      tx.objectStore("attempts").put({ ...attempt, lastSeq: seq, sealed: true }),
      tx.done,
    ]);
    return;
  }
}

/** The oldest pending events, in order. */
export async function pendingEvents(attemptId: string, limit: number): Promise<LocalEvent[]> {
  const db = await localDb();
  return db.getAllFromIndex("events", "by-status", [attemptId, "pending"], limit);
}

export async function countPending(attemptId: string): Promise<number> {
  const db = await localDb();
  return db.countFromIndex("events", "by-status", [attemptId, "pending"]);
}

/** Apply a server reply: events up to confirmedUpTo are confirmed. */
export async function markConfirmed(
  attemptId: string,
  confirmedUpTo: number,
  status: AttemptStatus,
  clockOffsetMs: number,
): Promise<LocalAttempt | undefined> {
  const db = await localDb();
  const tx = db.transaction(["attempts", "events"], "readwrite");
  const events = tx.objectStore("events");
  for (const e of await events.index("by-status").getAll([attemptId, "pending"])) {
    if (e.seq <= confirmedUpTo) await events.put({ ...e, status: "confirmed" });
  }
  const attempt = await tx.objectStore("attempts").get(attemptId);
  if (attempt) {
    attempt.confirmedUpTo = Math.max(attempt.confirmedUpTo, confirmedUpTo);
    attempt.serverStatus = status;
    attempt.clockOffsetMs = clockOffsetMs;
    // Closed on the server: nothing more can be changed here either.
    if (status !== "in_progress") attempt.sealed = true;
    await tx.objectStore("attempts").put(attempt);
  }
  await tx.done;
  return attempt;
}

/** Remember how far the student has reached (after a key release). */
export async function setFurthestSection(attemptId: string, furthest: number) {
  const db = await localDb();
  const tx = db.transaction("attempts", "readwrite");
  const attempt = await tx.store.get(attemptId);
  if (attempt) await tx.store.put({ ...attempt, furthestSection: Math.max(attempt.furthestSection, furthest) });
  await tx.done;
}

/** The student is looking at this question: it counts as visited, and is where a reload returns to. */
export async function setQuestionVisited(attemptId: string, questionId: string) {
  const db = await localDb();
  const tx = db.transaction("attempts", "readwrite");
  const attempt = await tx.store.get(attemptId);
  if (attempt) {
    const visited = attempt.visited ?? [];
    await tx.store.put({
      ...attempt,
      visited: visited.includes(questionId) ? visited : [...visited, questionId],
      currentQuestion: questionId,
    });
  }
  await tx.done;
}

/** Mark or unmark a question for review (device only: it only changes the palette). */
export async function setQuestionMarked(attemptId: string, questionId: string, marked: boolean) {
  const db = await localDb();
  const tx = db.transaction("attempts", "readwrite");
  const attempt = await tx.store.get(attemptId);
  if (attempt) {
    const rest = (attempt.marked ?? []).filter((id) => id !== questionId);
    await tx.store.put({ ...attempt, marked: marked ? [...rest, questionId] : rest });
  }
  await tx.done;
}

export async function setCurrentSection(attemptId: string, position: number) {
  const db = await localDb();
  const tx = db.transaction("attempts", "readwrite");
  const attempt = await tx.store.get(attemptId);
  if (attempt) await tx.store.put({ ...attempt, currentSection: position });
  await tx.done;
}

/** Forget this attempt on this device (used when moving it here from another device). */
export async function resetAttempt(attemptId: string) {
  const db = await localDb();
  const tx = db.transaction(["attempts", "answers", "events", "sections"], "readwrite");
  await clearAttemptRows(tx, attemptId);
  await tx.objectStore("attempts").delete(attemptId);
  await tx.done;
}
