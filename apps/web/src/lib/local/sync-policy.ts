import type { Mode } from "@/lib/network/types";

// How the outbox behaves in each network mode (step 6). Pure: the sync engine
// asks it "given all this, when do I send next, and how?".
//
//               when to send                      batch  gzip     retry after failure
//   normal      ~1 s after the last change        50     no       2 s
//   cautious    immediately                       50     no       1 s
//   constrained a batch every 15 s                200    >2 KB    next tick
//   offline     never (queue only)                –      –        –  (the ping worker finds the way back)
//   recovery    immediately, back to back         200    >2 KB    1 s
//
// A slow server (fast pings, slow/failing sync) gets the constrained cadence
// whatever the network mode says: more requests would only make it worse.
// Some things never wait (except offline): a submission, the last minute of
// the exam, and a full batch.
//
// Step 10: a mode change the examiner hasn't heard about counts as work too,
// and an idle device sends an empty request every 30 s (a heartbeat), so the
// examiner's "last seen" stays fresh. Both carry the device's status report.

export const SYNC = {
  /** Normal: wait this long after the last change, so quick clicks go as one request... */
  debounceMs: 1_000,
  /** ...but never hold a change longer than this. */
  maxHoldMs: 5_000,
  /** Constrained / slow server: one batch per this interval. */
  intervalMs: 15_000,
  batchSmall: 50,
  batchLarge: 200,
  /** Only gzip bodies bigger than this (tiny ones don't shrink meaningfully). */
  compressOverBytes: 2_048,
  /** No batching in the exam's last minute. */
  urgentMsLeft: 60_000,
  retryMs: { normal: 2_000, cautious: 1_000, recovery: 1_000 },
  /** After 5xx replies: back off further each time (unless the server says Retry-After). */
  serverBackoffMs: [2_000, 4_000, 8_000, 30_000],
  /** A request that hangs (a black-holed connection) must not block the queue forever. */
  requestTimeoutMs: 15_000,
  /** Idle: one empty request this often, carrying the status report. */
  heartbeatMs: 30_000,
};

export type SyncInput = {
  /** Network mode; null while the monitor hasn't reported yet (treated as normal). */
  mode: Mode | null;
  serverSlow: boolean;
  /** Events waiting to be sent. */
  pending: number;
  /** No exchange with the server yet this page: send an (empty) hello. */
  needsHello: boolean;
  submitPending: boolean;
  /** Mode changes waiting to be reported to the server. */
  statusPending: boolean;
  /** Until the deadline, by the server clock; null if unknown. */
  msLeft: number | null;
  now: number;
  /** Latest and earliest unsent local change (0 = none). */
  lastChangeAt: number;
  firstChangeAt: number;
  /** When the last request went out (0 = never). */
  lastSendAt: number;
  /** Don't send before this (a failure's retry delay, or a server's Retry-After). */
  notBefore: number;
};

export type SyncPlan = {
  /** Why, in words (for the debug panel). */
  label: string;
  paused: boolean;
  /** When to send next (wall clock), or null when there's nothing to do. */
  sendAt: number | null;
  batchSize: number;
  compress: boolean;
  /** Wait this long after a network failure. */
  retryMs: number;
  /** Send even with no events: first contact, a status report or a heartbeat. */
  sendEmpty: boolean;
};

export function planSync(i: SyncInput): SyncPlan {
  const mode = i.mode ?? "normal";
  if (mode === "offline") {
    return {
      label: "offline: queued on device",
      paused: true,
      sendAt: null,
      batchSize: SYNC.batchSmall,
      compress: false,
      retryMs: 0,
      sendEmpty: false,
    };
  }

  const batching = mode === "constrained" || (i.serverSlow && mode !== "recovery");
  const large = batching || mode === "recovery";
  const batchSize = large ? SYNC.batchLarge : SYNC.batchSmall;

  let label: string;
  let sendAt: number;
  let retryMs: number;
  if (mode === "recovery") {
    label = "recovery: flush everything";
    sendAt = i.now;
    retryMs = SYNC.retryMs.recovery;
  } else if (batching) {
    label = mode === "constrained" ? "constrained: a batch every 15 s" : "server slow: a batch every 15 s";
    sendAt = i.lastSendAt + SYNC.intervalMs;
    retryMs = SYNC.intervalMs;
  } else if (mode === "cautious") {
    label = "cautious: send immediately";
    sendAt = i.now;
    retryMs = SYNC.retryMs.cautious;
  } else {
    label = "normal: ~1 s after the last change";
    sendAt = Math.min(i.lastChangeAt + SYNC.debounceMs, i.firstChangeAt + SYNC.maxHoldMs);
    retryMs = SYNC.retryMs.normal;
  }

  // Never held back.
  const urgent = i.submitPending
    ? "submission"
    : i.msLeft !== null && i.msLeft <= SYNC.urgentMsLeft
      ? "last minute"
      : i.pending >= batchSize
        ? "full batch"
        : i.needsHello
          ? "first contact"
          : null;
  if (urgent) {
    sendAt = i.now;
    label += ` (now: ${urgent})`;
  }

  const hasWork = i.pending > 0 || i.needsHello || i.statusPending;
  if (!hasWork) sendAt = i.lastSendAt + SYNC.heartbeatMs; // idle: heartbeat
  return {
    label,
    paused: false,
    // A failure's retry delay / the server's Retry-After still applies.
    sendAt: Math.max(sendAt, i.notBefore, i.now),
    batchSize,
    compress: large,
    retryMs,
    sendEmpty: i.pending === 0,
  };
}
