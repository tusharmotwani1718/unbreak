import type { AttemptStatus } from "./index";

/** Most events one sync request may carry (the client sends 50 or 200, depending on the network mode). */
export const MAX_SYNC_BATCH = 200;

/**
 * One change, numbered by the device. Answers with optionId null clear the
 * question. open_section: the student opened a section whose key was
 * prefetched (step 8); openedAt is the device's clock, informative only.
 */
export type SyncEvent =
  | { seq: number; type: "answer"; questionId: string; optionId: string | null }
  | { seq: number; type: "open_section"; position: number; openedAt: string }
  | { seq: number; type: "submit"; hash: string };

/** POST /api/sync body. An empty `events` list is a handshake. */
export type SyncRequest = {
  attemptId: string;
  clientId: string;
  events: SyncEvent[];
};

export type SyncErrorCode =
  | "UNAUTHORIZED"
  | "BAD_REQUEST"
  | "ATTEMPT_NOT_FOUND"
  | "WRONG_DEVICE"
  | "SEQ_GAP"
  | "INVALID_EVENT"
  | "SERVER_ERROR";

export type SyncResponse =
  | {
      ok: true;
      /** Every event up to and including this number has been applied. */
      confirmedUpTo: number;
      status: AttemptStatus;
      serverNow: string;
    }
  | { ok: false; code: SyncErrorCode; error: string };
