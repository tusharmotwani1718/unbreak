import { describe, expect, test } from "bun:test";
import { decidePrefetch, paceSec, PREFETCH, type PrefetchInput } from "./prefetch";

const base: PrefetchInput = {
  mode: "normal",
  hasNext: true,
  haveNextKey: false,
  total: 10,
  answered: 2,
  paceSec: 30,
  timeUntilBadSec: null,
};
const decide = (patch: Partial<PrefetchInput>) => decidePrefetch({ ...base, ...patch });

describe("pace", () => {
  test("defaults until there are two answers", () => {
    expect(paceSec([])).toBe(PREFETCH.defaultSecPerQuestion);
    expect(paceSec([1_000])).toBe(PREFETCH.defaultSecPerQuestion);
  });
  test("quick corrections (changing an answer within seconds) don't count as pace", () => {
    expect(paceSec([0, 400, 900, 1_300])).toBe(PREFETCH.defaultSecPerQuestion);
    expect(paceSec([0, 400, 30_400, 60_400])).toBe(30);
  });
  test("median gap, ignoring breaks", () => {
    // gaps: 20 s, 40 s, 30 s, and a 20-minute break (ignored) → median 30 s
    expect(paceSec([0, 20_000, 60_000, 90_000, 90_000 + 1_200_000])).toBe(30);
  });
});

describe("prefetch decision", () => {
  test("early in a section on a good network: not yet", () => {
    const d = decide({});
    expect(d.fetch).toBe(false);
    expect(d.etaSec).toBe(240); // 8 left × 30 s
  });

  test("cautious: fetch now, whatever the progress", () => {
    const d = decide({ mode: "cautious", answered: 0, timeUntilBadSec: 14 });
    expect(d.fetch).toBe(true);
    expect(d.reason).toContain("outage predicted in ~14s");
  });

  test("constrained: fetch now", () => {
    expect(decide({ mode: "constrained", answered: 0 }).fetch).toBe(true);
  });

  test("near the end (by ETA) in normal mode: fetch, covers outages nobody predicted", () => {
    expect(decide({ answered: 8 }).fetch).toBe(true); // 2 × 30 s = 60 s
  });

  test("near the end (by share) in normal mode: fetch", () => {
    expect(decide({ answered: 8, paceSec: 200 }).fetch).toBe(true); // 80% answered, slow pace
  });

  test("never: last section, key already here, or offline", () => {
    expect(decide({ mode: "cautious", hasNext: false }).fetch).toBe(false);
    expect(decide({ mode: "cautious", haveNextKey: true }).fetch).toBe(false);
    expect(decide({ mode: "offline", answered: 10 }).fetch).toBe(false);
  });
});
