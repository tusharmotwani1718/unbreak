import {
  MAX_SYNC_BATCH,
  type AttemptStatus,
  type SyncEvent,
  type SyncRequest,
  type SyncResponse,
} from "@unbreak/shared";
import { countPending, markConfirmed, pendingEvents } from "./attempt-store";
import type { LocalEvent } from "./db";

// The outbox sender. One request at a time: take the oldest pending events
// (up to MAX_SYNC_BATCH), POST them, mark everything up to the server's
// confirmedUpTo as confirmed, repeat until nothing is pending. Any failure
// just means "try again later": resending is harmless on the server.
//
// Timing here is deliberately simple (send right away, back off on failure).
// Step 6 makes it depend on the network mode.

export type SyncState = {
  /** Events saved on this device that the server hasn't confirmed yet. */
  pending: number;
  confirmedUpTo: number;
  /** At least one exchange with the server succeeded since the page opened. */
  connected: boolean;
  syncing: boolean;
  /** Why the last exchange failed; cleared by the next success. */
  problem: "offline" | "signed_out" | "server" | null;
  /** The server says the attempt has ended ('submitted' or 'expired'). */
  closedStatus: Exclude<AttemptStatus, "in_progress"> | null;
  /** The attempt now belongs to another device. */
  wrongDevice: boolean;
};

const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 15_000;
// A request that hangs (a black-holed connection) must not block the queue forever.
const REQUEST_TIMEOUT_MS = 15_000;

type Outcome = "ok" | "retry" | "halt";

function toWire(e: LocalEvent): SyncEvent {
  return e.type === "answer"
    ? { seq: e.seq, type: "answer", questionId: e.questionId, optionId: e.optionId }
    : { seq: e.seq, type: "submit", hash: e.hash };
}

/** Run fn while holding a lock shared by every tab of this browser. */
async function withLock(name: string, fn: () => Promise<void>): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.locks) await navigator.locks.request(name, fn);
  else await fn();
}

export class SyncEngine {
  private state: SyncState;
  private listeners = new Set<() => void>();
  private running = false;
  private again = false;
  private stopped = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryDelay = RETRY_MIN_MS;

  constructor(
    private readonly attemptId: string,
    private readonly clientId: string,
    initial: { pending: number; confirmedUpTo: number },
  ) {
    this.state = {
      ...initial,
      connected: false,
      syncing: false,
      problem: null,
      closedStatus: null,
      wrongDevice: false,
    };
  }

  // ---- React glue (useSyncExternalStore) ----------------------------------
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getState = () => this.state;

  private set(patch: Partial<SyncState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  // ---- lifecycle -----------------------------------------------------------
  start() {
    window.addEventListener("online", this.kick);
    this.kick();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    window.removeEventListener("online", this.kick);
  }

  /** Something was saved locally, or the network is back: sync now. */
  kick = () => {
    if (this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    void this.run();
  };

  // ---- the loop ------------------------------------------------------------
  private halted() {
    return this.stopped || this.state.wrongDevice || this.state.closedStatus !== null;
  }

  private async run() {
    this.running = true;
    clearTimeout(this.retryTimer);
    try {
      do {
        this.again = false;
        await withLock(`unbreak-sync:${this.attemptId}`, () => this.drain());
      } while (this.again && !this.halted());
    } finally {
      this.running = false;
    }
  }

  private async drain() {
    while (!this.halted()) {
      const batch = await pendingEvents(this.attemptId, MAX_SYNC_BATCH);
      // Nothing to send. The first time, still say hello: that binds this
      // device to the attempt and tells us if it ended meanwhile.
      if (batch.length === 0 && this.state.connected) {
        this.set({ pending: 0 });
        return;
      }

      this.set({ syncing: true });
      const outcome = await this.send(batch);
      this.set({ syncing: false });

      if (outcome === "retry") this.scheduleRetry();
      if (outcome !== "ok" || batch.length === 0) return;
    }
  }

  private scheduleRetry() {
    if (this.halted()) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(this.kick, this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, RETRY_MAX_MS);
  }

  private async send(batch: LocalEvent[]): Promise<Outcome> {
    const body: SyncRequest = { attemptId: this.attemptId, clientId: this.clientId, events: batch.map(toWire) };
    const key = batch.length
      ? `${this.attemptId}:${batch[0].seq}-${batch[batch.length - 1].seq}`
      : `${this.attemptId}:hello`;

    let res: SyncResponse;
    try {
      const http = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify(body),
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      try {
        res = (await http.json()) as SyncResponse;
      } catch {
        // Not our JSON: a proxy error page, or the body was cut off.
        this.set({ problem: "server" });
        return "retry";
      }
    } catch {
      // No response at all: offline, or the request timed out.
      this.set({ problem: "offline" });
      return "retry";
    }

    if (!res.ok) {
      if (res.code === "WRONG_DEVICE") {
        this.set({ wrongDevice: true, problem: null });
        return "halt";
      }
      this.set({ problem: res.code === "UNAUTHORIZED" ? "signed_out" : "server" });
      return "retry";
    }

    await markConfirmed(this.attemptId, res.confirmedUpTo, res.status);
    this.retryDelay = RETRY_MIN_MS;
    this.set({
      connected: true,
      problem: null,
      confirmedUpTo: res.confirmedUpTo,
      pending: await countPending(this.attemptId),
      closedStatus: res.status === "in_progress" ? null : res.status,
    });

    // Defensive: an open attempt should have applied the whole batch.
    const last = batch[batch.length - 1];
    if (last && res.status === "in_progress" && res.confirmedUpTo < last.seq) {
      this.set({ problem: "server" });
      return "retry";
    }
    return "ok";
  }
}
