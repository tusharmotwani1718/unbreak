import { describe, expect, test } from "bun:test";
import { planSync, SYNC, type SyncInput } from "./sync-policy";

const NOW = 1_000_000;
const base: SyncInput = {
  mode: "normal",
  serverSlow: false,
  pending: 1,
  needsHello: false,
  submitPending: false,
  statusPending: false,
  msLeft: 30 * 60_000,
  now: NOW,
  lastChangeAt: NOW,
  firstChangeAt: NOW,
  lastSendAt: NOW - 3_000,
  notBefore: 0,
};
const plan = (patch: Partial<SyncInput>) => planSync({ ...base, ...patch });

describe("per mode", () => {
  test("normal: ~1 s after the last change, small batches, no gzip", () => {
    const p = plan({});
    expect(p.sendAt).toBe(NOW + SYNC.debounceMs);
    expect(p.batchSize).toBe(50);
    expect(p.compress).toBe(false);
  });

  test("normal: a stream of clicks can't hold a change longer than 5 s", () => {
    expect(plan({ lastChangeAt: NOW, firstChangeAt: NOW - 4_500 }).sendAt).toBe(NOW + 500);
  });

  test("cautious: immediately", () => {
    expect(plan({ mode: "cautious" }).sendAt).toBe(NOW);
  });

  test("constrained: one batch per 15 s, large, gzip", () => {
    const p = plan({ mode: "constrained", lastSendAt: NOW - 5_000 });
    expect(p.sendAt).toBe(NOW + 10_000);
    expect(p.batchSize).toBe(200);
    expect(p.compress).toBe(true);
  });

  test("offline: paused, nothing scheduled", () => {
    const p = plan({ mode: "offline", submitPending: true });
    expect(p.paused).toBe(true);
    expect(p.sendAt).toBeNull();
  });

  test("recovery: flush now, large batches", () => {
    const p = plan({ mode: "recovery", pending: 120 });
    expect(p.sendAt).toBe(NOW);
    expect(p.batchSize).toBe(200);
  });

  test("no monitor yet behaves like normal", () => {
    expect(plan({ mode: null }).sendAt).toBe(NOW + SYNC.debounceMs);
  });
});

describe("slow server", () => {
  test("network fine but server slow: batch like constrained", () => {
    const p = plan({ serverSlow: true, lastSendAt: NOW - 1_000 });
    expect(p.label).toContain("server slow");
    expect(p.sendAt).toBe(NOW + 14_000);
  });

  test("recovery still flushes even if the server was slow", () => {
    expect(plan({ mode: "recovery", serverSlow: true }).sendAt).toBe(NOW);
  });

  test("a Retry-After / backoff gate is respected, even when urgent", () => {
    expect(plan({ submitPending: true, notBefore: NOW + 8_000 }).sendAt).toBe(NOW + 8_000);
  });
});

describe("never held back (except offline)", () => {
  test.each([
    ["submission", { submitPending: true }],
    ["last minute", { msLeft: 45_000 }],
    ["full batch", { pending: 200 }],
  ])("%s goes out now even in constrained", (_, patch) => {
    expect(plan({ mode: "constrained", lastSendAt: NOW - 1_000, ...patch }).sendAt).toBe(NOW);
  });

  test("first contact (hello) goes out now with nothing pending", () => {
    expect(plan({ pending: 0, needsHello: true }).sendAt).toBe(NOW);
  });

  test("nothing pending and already connected: only the heartbeat (step 10)", () => {
    expect(plan({ pending: 0 }).sendAt).toBe(NOW - 3_000 + SYNC.heartbeatMs);
  });
});

describe("status report and heartbeat (step 10)", () => {
  test("idle: an empty request 30 s after the last one", () => {
    const p = plan({ pending: 0, lastChangeAt: 0, firstChangeAt: 0, lastSendAt: NOW - 10_000 });
    expect(p.sendAt).toBe(NOW + 20_000);
    expect(p.sendEmpty).toBe(true);
  });

  test("an unreported mode change goes out right away (normal / cautious)", () => {
    expect(plan({ pending: 0, lastChangeAt: 0, firstChangeAt: 0, statusPending: true }).sendAt).toBe(NOW);
    expect(plan({ mode: "cautious", pending: 0, lastChangeAt: 0, firstChangeAt: 0, statusPending: true }).sendAt).toBe(NOW);
  });

  test("constrained: a status report waits for the next batch slot", () => {
    const p = plan({ mode: "constrained", pending: 0, statusPending: true, lastSendAt: NOW - 5_000 });
    expect(p.sendAt).toBe(NOW + 10_000);
  });

  test("offline: no heartbeat", () => {
    expect(plan({ mode: "offline", pending: 0 }).sendAt).toBeNull();
  });

  test("with events pending, it's an ordinary batch", () => {
    expect(plan({}).sendEmpty).toBe(false);
  });
});
