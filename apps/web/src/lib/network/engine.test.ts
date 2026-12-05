import { describe, expect, test } from "bun:test";
import { NetworkEngine } from "./engine";
import { fitLine } from "./stats";
import type { Mode, NetworkSnapshot } from "./types";

// Synthetic scenarios: the engine schedules its own pings (nextPingDelay) and
// a function of time decides what each ping sees.

type Net = (tSec: number) => { rtt: number } | { fail: "network" | "timeout" | "server" };

function simulate(net: Net, seconds: number, opts: { setupFirst?: boolean } = {}) {
  const start = 1_000_000;
  const engine = new NetworkEngine(start);
  let t = start;
  let first = true;
  const modes: { mode: Mode; t: number }[] = [];
  let last: NetworkSnapshot | null = null;
  while (t < start + seconds * 1000) {
    const r = net((t - start) / 1000);
    last = engine.addPing({
      at: t,
      ok: "rtt" in r,
      rtt: "rtt" in r ? r.rtt : null,
      failure: "fail" in r ? r.fail : null,
      setup: Boolean(opts.setupFirst && first),
      downloading: false,
    });
    first = false;
    if (modes.at(-1)?.mode !== last.mode) modes.push({ mode: last.mode, t: (t - start) / 1000 });
    t += engine.nextPingDelay();
  }
  return { engine, modes, last: last!, firstTime: (m: Mode) => modes.find((x) => x.mode === m)?.t ?? null };
}

const noise = (seed: number) => {
  let s = seed;
  return () => ((s = (s * 9301 + 49297) % 233280) / 233280) * 2 - 1; // -1..1, deterministic
};

describe("fitLine", () => {
  test("recovers a clean slope with r2 = 1", () => {
    const fit = fitLine([0, 1, 2, 3].map((x) => ({ x, y: 10 + 5 * x })))!;
    expect(fit.slope).toBeCloseTo(5);
    expect(fit.r2).toBeCloseTo(1);
  });
  test("scattered points get a low r2", () => {
    const fit = fitLine([10, 50, 12, 48, 11, 52].map((y, x) => ({ x, y })))!;
    expect(fit.r2).toBeLessThan(0.3);
  });
});

describe("stable networks stay normal", () => {
  test("a steady 4G-like connection (60 ms ± 8)", () => {
    const n = noise(1);
    const { modes, last } = simulate(() => ({ rtt: 60 + 8 * n() }), 120);
    expect(modes.map((m) => m.mode)).toEqual(["normal"]);
    expect(last.health).toBe("good");
    expect(last.probability).toBeLessThan(0.25);
  });

  test("localhost noise (2 ms ± 1.5) doesn't turn into big ratios", () => {
    const n = noise(2);
    const { modes, last } = simulate(() => ({ rtt: 2 + 1.5 * n() }), 120);
    expect(modes.map((m) => m.mode)).toEqual(["normal"]);
    expect(last.rtt.badThreshold).toBe(400); // the floor
    expect(last.probability).toBeLessThan(0.1);
  });

  test("a slow but steady connection (350 ms) is normal for itself", () => {
    const n = noise(3);
    const { modes, last } = simulate(() => ({ rtt: 350 + 15 * n() }), 180);
    expect(modes.map((m) => m.mode)).toEqual(["normal"]);
    expect(last.rtt.badThreshold).toBeGreaterThan(1000);
  });
});

describe("a degrading network is predicted before it's bad", () => {
  test("RTT climbing 20 ms/s from 50 ms: cautious first, constrained later", () => {
    const n = noise(4);
    const { firstTime, last } = simulate((s) => ({ rtt: (s < 20 ? 50 : 50 + 20 * (s - 20)) + 5 * n() }), 70);
    const cautious = firstTime("cautious");
    const constrained = firstTime("constrained");
    expect(cautious).not.toBeNull();
    expect(constrained).not.toBeNull();
    expect(cautious!).toBeLessThan(constrained!);
    // RTT crosses 400 ms at ~37.5 s; the warning should come well before that.
    expect(cautious!).toBeLessThan(35);
    expect(last.mode).toBe("constrained");
  });

  test("a steep ramp from a fast connection (4 ms, +30 ms/s, the Toxiproxy scenario) warns first", () => {
    const n = noise(8);
    const { firstTime, last } = simulate((s) => ({ rtt: (s < 20 ? 4 : 4 + 30 * (s - 20)) + 3 * n() }), 45);
    expect(firstTime("cautious")).not.toBeNull();
    expect(firstTime("cautious")!).toBeLessThan(firstTime("constrained")!);
    expect(last.mode).toBe("constrained");
  });

  test("after a ramp, a plateau and a sudden recovery, it's back to normal soon", () => {
    // 4 ms, ramp to 900 ms, hold, then the latency vanishes at 70 s.
    const { modes } = simulate((s) => ({ rtt: s < 20 ? 4 : s < 70 ? Math.min(900, 4 + 30 * (s - 20)) : 4 }), 110);
    const back = modes.findLast((m) => m.mode === "normal")!;
    expect(back.t).toBeGreaterThan(70);
    expect(back.t).toBeLessThan(90);
  });

  test("a jitter storm raises the risk even before RTT climbs", () => {
    const n = noise(5);
    const { last } = simulate((s) => ({ rtt: s < 40 ? 60 + 5 * n() : 100 + 90 * n() }), 50);
    expect(last.scores.jitter).toBeGreaterThan(0.1);
  });
});

describe("offline and recovery", () => {
  test("two failed pings mean offline; then recovery; then normal", () => {
    const { modes, engine } = simulate((s) => (s >= 30 && s < 60 ? { fail: "network" } : { rtt: 60 }), 110);
    expect(modes.map((m) => m.mode)).toEqual(["normal", "offline", "recovery", "normal"]);
    const offline = modes.find((m) => m.mode === "offline")!.t;
    expect(offline - 30).toBeLessThan(6); // noticed within a few seconds
    expect(engine.machine.history.at(-1)!.reason).toBe("back and stable");
  });

  test("offline backs off 2 → 4 → 8 → 15 s", () => {
    const engine = new NetworkEngine(0);
    let t = 0;
    for (let i = 0; i < 2; i++) {
      engine.addPing({ at: t, ok: false, rtt: null, failure: "timeout", setup: false, downloading: false });
      t += 1000;
    }
    expect(engine.mode).toBe("offline");
    expect([1, 2, 3, 4, 5].map(() => engine.nextPingDelay())).toEqual([2000, 4000, 8000, 15000, 15000]);
  });

  test("the browser's offline event is trusted immediately", () => {
    const engine = new NetworkEngine(0);
    expect(engine.setBrowserOnline(false, 10).mode).toBe("offline");
  });

  test("5xx replies are a server problem, not offline", () => {
    const { modes, last } = simulate((s) => (s > 10 ? { fail: "server" } : { rtt: 60 }), 40);
    expect(modes.map((m) => m.mode)).not.toContain("offline");
    expect(last.failures.server).toBeGreaterThan(0);
    expect(last.failures.consecutive).toBe(0);
  });
});

describe("cleaning and stepping down", () => {
  test("a setup ping (new connection) is ignored", () => {
    const { last } = simulate(() => ({ rtt: 40 }), 3, { setupFirst: true });
    expect(last.history[0].setup).toBe(true);
    expect(last.rtt.fast).toBeNull(); // the only reading was the setup one
  });

  test("constrained steps back to normal after 10 s of good health", () => {
    const n = noise(6);
    const { modes } = simulate((s) => ({ rtt: s >= 20 && s < 40 ? 900 + 20 * n() : 60 + 5 * n() }), 100);
    const seq = modes.map((m) => m.mode);
    expect(seq).toContain("constrained");
    expect(seq.at(-1)).toBe("normal");
    const back = modes.findLast((m) => m.mode === "normal")!.t;
    expect(back).toBeGreaterThanOrEqual(50); // ≥ 10 s after it got good at 40 s
  });

  test("normal RTT doesn't drift up while constrained", () => {
    const { last } = simulate((s) => ({ rtt: s < 30 ? 60 : 1200 }), 90);
    expect(last.mode).toBe("constrained");
    expect(last.rtt.slow!).toBeLessThan(150);
  });

  test("a connection that settles slower but steady (WiFi → 3G) is learned as the new normal", () => {
    const n = noise(7);
    const { last } = simulate((s) => ({ rtt: (s < 30 ? 50 : 350) + 10 * n() }), 400);
    expect(last.mode).toBe("normal");
    expect(last.rtt.slow!).toBeGreaterThan(250); // baseline moved toward 350
    expect(last.health).toBe("good");
  });
});

describe("server health (from app requests)", () => {
  const req = (engine: NetworkEngine, serverMs: number | null, failure: "server" | null = null) =>
    engine.addRequest({ ok: failure === null, failure, serverMs });
  const serverOf = (engine: NetworkEngine) =>
    engine.addPing({ at: 0, ok: true, rtt: 5, failure: null, setup: false, downloading: false }).server!;

  test("600 ms is normal for a remote database; tripling it is slow", () => {
    const engine = new NetworkEngine(0);
    for (let i = 0; i < 10; i++) req(engine, 600);
    expect(serverOf(engine).slow).toBe(false);
    for (let i = 0; i < 4; i++) req(engine, 1_900);
    expect(serverOf(engine).slow).toBe(true);
    expect(serverOf(engine).normalMs).toBeLessThan(800); // didn't learn the slow values
  });

  test("a fast server getting a bit slower isn't 'slow' below 1.5 s", () => {
    const engine = new NetworkEngine(0);
    for (let i = 0; i < 10; i++) req(engine, 50);
    for (let i = 0; i < 5; i++) req(engine, 900);
    expect(serverOf(engine).slow).toBe(false);
  });

  test("two 5xx in a row mean a struggling server; a success clears it", () => {
    const engine = new NetworkEngine(0);
    req(engine, 100);
    req(engine, null, "server");
    req(engine, null, "server");
    expect(serverOf(engine).slow).toBe(true);
    req(engine, 100);
    expect(serverOf(engine).slow).toBe(false);
  });
});
