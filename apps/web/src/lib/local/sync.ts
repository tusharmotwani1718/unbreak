import {
  type AttemptStatus,
  type DeviceStatus,
  type SyncEvent,
  type SyncRequest,
  type SyncResponse,
} from "@unbreak/shared";
import { trackedFetch } from "@/lib/network/tracked-fetch";
import type { Mode } from "@/lib/network/types";
import { countPending, markConfirmed, pendingEvents } from "./attempt-store";
import type { LocalEvent } from "./db";
import { planSync, SYNC, type SyncPlan } from "./sync-policy";

// The outbox sender. One request at a time: take the oldest pending events,
// POST them, mark everything up to the server's confirmedUpTo as confirmed.
// Resending is harmless on the server, so any failure just means "later".
//
// WHEN to send and HOW (batch size, gzip, retry delay) is decided by the sync
// policy (sync-policy.ts) from the network mode, the server's health, the
// queue and the clock. This class only keeps the facts the policy needs and
// runs a single timer for the next send.
//
// Step 10: every request also carries a small status report for the
// examiner's dashboard: the mode, what's still waiting here, mode changes not
// reported yet (kept in localStorage, so ones made offline survive a reload)
// and when the batch's events were made.

/** A server-clock reading and the performance.now() at which it was true. */
export type ClockAnchor = { serverMs: number; perfMs: number };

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
  /** Latest server-clock reading, for the timer. Replaced only when it moved noticeably. */
  clock: ClockAnchor;
  /** What the policy says right now. */
  plan: Pick<SyncPlan, "label" | "paused" | "batchSize" | "compress">;
  /** When the next request is due (wall clock), or null. */
  nextSendAt: number | null;
  lastBatch: { events: number; bytes: number; sentBytes: number; ms: number; at: number } | null;
  /** Requests sent since the page opened. */
  requests: number;
};

// Re-anchor the timer only when the new reading differs by more than this,
// so the countdown doesn't twitch by a few milliseconds on every sync.
const CLOCK_TOLERANCE_MS = 500;
const SIGNED_OUT_RETRY_MS = 30_000;
/** Unreported mode changes kept at most (the oldest are dropped). */
const MAX_QUEUED_MODES = 50;

type ModeChange = DeviceStatus["modes"][number];

type Outcome = { kind: "ok" } | { kind: "retry"; delayMs: number } | { kind: "halt" };

function toWire(e: LocalEvent): SyncEvent {
  switch (e.type) {
    case "answer":
      return { seq: e.seq, type: "answer", questionId: e.questionId, optionId: e.optionId };
    case "open_section":
      return { seq: e.seq, type: "open_section", position: e.position, openedAt: e.openedAt };
    case "submit":
      return { seq: e.seq, type: "submit", hash: e.hash };
  }
}

/** Run fn while holding a lock shared by every tab of this browser. */
async function withLock(name: string, fn: () => Promise<void>): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.locks) await navigator.locks.request(name, fn);
  else await fn();
}

async function gzip(text: string): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Retry-After: seconds, or an HTTP date. */
function retryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const secs = Number(header);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

export class SyncEngine {
  private state: SyncState;
  private listeners = new Set<() => void>();
  private stopped = false;
  private running = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  // Facts for the policy.
  private network: { mode: Mode | null; serverSlow: boolean } = { mode: null, serverSlow: false };
  private modeQueue: ModeChange[];
  private lastChangeAt = 0;
  private firstChangeAt = 0;
  private lastSendAt = 0;
  private notBefore = 0;
  private serverErrors = 0;
  private submitPending: boolean;
  private readonly deadlineMs: number;

  constructor(
    private readonly attemptId: string,
    private readonly clientId: string,
    initial: { pending: number; confirmedUpTo: number; clock: ClockAnchor; deadlineAt: string; sealed: boolean },
  ) {
    this.deadlineMs = Date.parse(initial.deadlineAt);
    this.modeQueue = this.loadModes();
    // Sealed with events still pending: the submission is among them.
    this.submitPending = initial.sealed && initial.pending > 0;
    this.state = {
      pending: initial.pending,
      confirmedUpTo: initial.confirmedUpTo,
      clock: initial.clock,
      connected: false,
      syncing: false,
      problem: null,
      closedStatus: null,
      wrongDevice: false,
      plan: { label: "starting", paused: false, batchSize: SYNC.batchSmall, compress: false },
      nextSendAt: null,
      lastBatch: null,
      requests: 0,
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

  // ---- inputs ----------------------------------------------------------------
  start() {
    window.addEventListener("online", this.schedule);
    this.schedule();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    window.removeEventListener("online", this.schedule);
  }

  /** A change was saved on this device. */
  changed(kind: "answer" | "submit") {
    const now = Date.now();
    this.firstChangeAt ||= now;
    this.lastChangeAt = now;
    if (kind === "submit") this.submitPending = true;
    this.set({ pending: this.state.pending + 1 });
    this.schedule();
  }

  /** The network monitor's view changed. */
  setNetwork(mode: Mode | null, serverSlow: boolean, reason = "") {
    const entered = mode !== this.network.mode ? mode : null;
    if (entered) this.queueMode({ mode: entered, from: this.network.mode, reason, at: new Date(this.serverNow()).toISOString() });
    this.network = { mode, serverSlow };
    // An outage is predicted, or we just came back: don't sit on a failure's retry delay.
    if (entered === "cautious" || entered === "recovery") this.notBefore = 0;
    this.schedule();
  }

  // ---- scheduling ------------------------------------------------------------
  private halted() {
    return this.stopped || this.state.wrongDevice || this.state.closedStatus !== null;
  }

  /** The server clock, as estimated from the latest reading. */
  private serverNow() {
    const { serverMs, perfMs } = this.state.clock;
    return serverMs + (performance.now() - perfMs);
  }

  // ---- mode changes for the examiner (step 10) -----------------------------
  private get modesKey() {
    return `unbreak:modes:${this.attemptId}`;
  }

  private loadModes(): ModeChange[] {
    try {
      const saved = JSON.parse(localStorage.getItem(this.modesKey) ?? "[]");
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  }

  private saveModes() {
    try {
      localStorage.setItem(this.modesKey, JSON.stringify(this.modeQueue));
    } catch {
      // Storage full or blocked: the dashboard just misses a few mode changes.
    }
  }

  private queueMode(change: ModeChange) {
    this.modeQueue = [...this.modeQueue, change].slice(-MAX_QUEUED_MODES);
    this.saveModes();
  }

  private plan(now: number): SyncPlan {
    const serverNow = this.serverNow();
    return planSync({
      mode: this.network.mode,
      serverSlow: this.network.serverSlow,
      pending: this.state.pending,
      needsHello: !this.state.connected,
      submitPending: this.submitPending,
      statusPending: this.modeQueue.length > 0,
      msLeft: this.deadlineMs - serverNow,
      now,
      lastChangeAt: this.lastChangeAt,
      firstChangeAt: this.firstChangeAt,
      lastSendAt: this.lastSendAt,
      notBefore: this.notBefore,
    });
  }

  /** (Re)plan the next send. While a send is running, it re-plans when done. */
  schedule = () => {
    clearTimeout(this.timer);
    if (this.halted()) {
      this.set({ nextSendAt: null });
      return;
    }
    if (this.running) return;
    const now = Date.now();
    const plan = this.plan(now);
    this.set({
      plan: { label: plan.label, paused: plan.paused, batchSize: plan.batchSize, compress: plan.compress },
      nextSendAt: plan.sendAt,
    });
    if (plan.sendAt !== null) this.timer = setTimeout(() => void this.run(), plan.sendAt - now);
  };

  private async run() {
    if (this.running || this.halted()) return;
    this.running = true;
    try {
      await withLock(`unbreak-sync:${this.attemptId}`, () => this.drain());
    } finally {
      this.running = false;
      this.schedule();
    }
  }

  /** Send batches for as long as the policy says one is due now. */
  private async drain() {
    while (!this.halted()) {
      const now = Date.now();
      const plan = this.plan(now);
      if (plan.sendAt === null || plan.sendAt > now) return;

      const batch = await pendingEvents(this.attemptId, plan.batchSize);
      if (batch.length === 0 && this.state.connected && !plan.sendEmpty) {
        this.set({ pending: 0 });
        return;
      }

      // Everything changed so far is in this batch (or an earlier one).
      this.firstChangeAt = 0;
      this.lastChangeAt = 0;
      this.lastSendAt = now;
      this.set({ syncing: true, nextSendAt: null, requests: this.state.requests + 1 });
      const outcome = await this.send(batch, plan.compress, plan.retryMs);
      this.set({ syncing: false });

      if (outcome.kind === "retry") this.notBefore = Date.now() + outcome.delayMs;
      if (outcome.kind !== "ok" || batch.length === 0) return;
    }
  }

  /** Does this reading disagree with the current anchor by more than the tolerance? */
  private drifted(next: ClockAnchor) {
    const projected = this.state.clock.serverMs + (next.perfMs - this.state.clock.perfMs);
    return Math.abs(projected - next.serverMs) > CLOCK_TOLERANCE_MS;
  }

  private serverBackoff(retryAfter: number | null) {
    this.serverErrors++;
    const steps = SYNC.serverBackoffMs;
    return retryAfter ?? steps[Math.min(this.serverErrors - 1, steps.length - 1)];
  }

  // ---- one request -----------------------------------------------------------
  /** The status report that goes with a request. */
  private status(batch: LocalEvent[]): DeviceStatus {
    // Device clock → server clock, for when these events were made.
    const offset = this.serverNow() - Date.now();
    const made = batch.length
      ? {
          from: new Date(Math.min(...batch.map((e) => e.createdAt)) + offset).toISOString(),
          to: new Date(Math.max(...batch.map((e) => e.createdAt)) + offset).toISOString(),
        }
      : undefined;
    return {
      mode: this.network.mode,
      pending: Math.max(0, this.state.pending - batch.length),
      modes: this.modeQueue,
      made,
    };
  }

  private async send(batch: LocalEvent[], compress: boolean, retryMs: number): Promise<Outcome> {
    const status = this.status(batch);
    const json = JSON.stringify({
      attemptId: this.attemptId,
      clientId: this.clientId,
      events: batch.map(toWire),
      status,
    } satisfies SyncRequest);
    const zipped = compress && json.length > SYNC.compressOverBytes ? await gzip(json) : null;
    const key = batch.length
      ? `${this.attemptId}:${batch[0].seq}-${batch[batch.length - 1].seq}`
      : `${this.attemptId}:hello`;

    const sentPerf = performance.now();
    const sentWall = Date.now();
    const result = await trackedFetch("/api/sync", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": key,
        ...(zipped ? { "Content-Encoding": "gzip" } : {}),
      },
      body: zipped ?? json,
      cache: "no-store",
      timeoutMs: SYNC.requestTimeoutMs,
    });
    this.set({
      lastBatch: {
        events: batch.length,
        bytes: json.length,
        sentBytes: zipped?.byteLength ?? json.length,
        ms: result.totalMs,
        at: Date.now(),
      },
    });

    if (!result.response) {
      // No response at all: offline, or the request timed out.
      this.set({ problem: "offline" });
      return { kind: "retry", delayMs: retryMs };
    }
    const retryAfter = retryAfterMs(result.response.headers.get("Retry-After"));

    let res: SyncResponse;
    try {
      res = (await result.response.json()) as SyncResponse;
    } catch {
      // Not our JSON: a proxy's error page (server side), or the body was cut off (network).
      if (result.outcome === "ok") {
        this.set({ problem: "offline" });
        return { kind: "retry", delayMs: retryMs };
      }
      this.set({ problem: "server" });
      return { kind: "retry", delayMs: this.serverBackoff(retryAfter) };
    }

    if (!res.ok) {
      if (res.code === "WRONG_DEVICE") {
        this.set({ wrongDevice: true, problem: null });
        return { kind: "halt" };
      }
      if (res.code === "UNAUTHORIZED") {
        this.set({ problem: "signed_out" });
        return { kind: "retry", delayMs: SIGNED_OUT_RETRY_MS };
      }
      this.set({ problem: "server" });
      return { kind: "retry", delayMs: this.serverBackoff(retryAfter) };
    }

    // The server read its clock somewhere between send and receive; assume
    // halfway (as NTP does), so the network delay mostly cancels out.
    const now = performance.now();
    const serverMs = Date.parse(res.serverNow);
    const clock = { serverMs, perfMs: (sentPerf + now) / 2 };
    const offsetMs = serverMs - (sentWall + Date.now()) / 2;

    await markConfirmed(this.attemptId, res.confirmedUpTo, res.status, offsetMs);
    // The server has these mode changes now (more may have been queued meanwhile).
    const reported = new Set(status.modes.map((m) => m.at + m.mode));
    this.modeQueue = this.modeQueue.filter((m) => !reported.has(m.at + m.mode));
    this.saveModes();
    this.serverErrors = 0;
    this.notBefore = 0;
    const pending = await countPending(this.attemptId);
    if (pending === 0) this.submitPending = false;
    this.set({
      clock: this.drifted(clock) ? clock : this.state.clock,
      connected: true,
      problem: null,
      confirmedUpTo: res.confirmedUpTo,
      pending,
      closedStatus: res.status === "in_progress" ? null : res.status,
    });

    // Defensive: an open attempt should have applied the whole batch.
    const last = batch[batch.length - 1];
    if (last && res.status === "in_progress" && res.confirmedUpTo < last.seq) {
      this.set({ problem: "server" });
      return { kind: "retry", delayMs: this.serverBackoff(retryAfter) };
    }
    return { kind: "ok" };
  }
}
