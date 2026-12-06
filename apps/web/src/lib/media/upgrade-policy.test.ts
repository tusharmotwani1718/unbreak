import { describe, expect, test } from "bun:test";
import type { ThroughputInfo } from "@/lib/network/types";
import { decideUpgrade, UPGRADE, type UpgradeInput } from "./upgrade-policy";

const base: UpgradeInput = { mode: "normal", saveData: false, serverSlow: false, throughput: null };
const decide = (patch: Partial<UpgradeInput>) => decideUpgrade({ ...base, ...patch });
const tp = (mbps: number, trust: ThroughputInfo["trust"]): ThroughputInfo => ({
  bps: mbps * 1e6,
  smoothedBps: mbps * 1e6,
  ageMs: 0,
  trust,
  rttAtMeasure: null,
});

describe("high-res upgrade", () => {
  test("normal, bandwidth unknown: go, no size limit yet (the download measures it)", () => {
    const d = decide({});
    expect(d.allowed).toBe(true);
    expect(d.maxBytes).toBeNull();
  });

  test("only normal mode upgrades", () => {
    for (const mode of ["cautious", "recovery", "constrained", "offline", null] as const) {
      expect(decide({ mode }).allowed).toBe(false);
    }
    expect(decide({ mode: "cautious" }).reason).toContain("outage predicted");
  });

  test("never with data saver, or while the server struggles", () => {
    expect(decide({ saveData: true }).allowed).toBe(false);
    expect(decide({ serverSlow: true }).allowed).toBe(false);
  });

  test("a fresh reading sets the size limit: what downloads in 5 s", () => {
    // 2 Mbps = 250 KB/s → 1.25 MB in 5 s
    expect(decide({ throughput: tp(2, "fresh") }).maxBytes).toBe(250_000 * UPGRADE.maxSeconds);
    // 0.4 Mbps = 50 KB/s → 250 KB: a 15 KB diagram fits, a 400 KB photo doesn't
    const slow = decide({ throughput: tp(0.4, "fresh") });
    expect(slow.allowed).toBe(true);
    expect(slow.maxBytes).toBe(250_000);
  });

  test("an older reading counts at half", () => {
    expect(decide({ throughput: tp(0.8, "discounted") }).maxBytes).toBe(decide({ throughput: tp(0.4, "fresh") }).maxBytes);
  });

  test("so slow that nothing useful fits: off", () => {
    const d = decide({ throughput: tp(0.01, "fresh") }); // 10 kbps → 6 KB in 5 s
    expect(d.allowed).toBe(false);
    expect(d.reason).toContain("too slow");
  });

  test("a stale reading is ignored", () => {
    expect(decide({ throughput: tp(0.01, "unknown") }).allowed).toBe(true);
  });
});
