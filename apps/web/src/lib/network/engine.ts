import { MODES, PING, PREDICTION, SMOOTHING, THRESHOLDS, THROUGHPUT, WINDOWS } from "./config";
import { ModeMachine } from "./mode";
import { clamp, Ewma, fitLine } from "./stats";
import type {
  FailureKind,
  Health,
  NetInfo,
  NetworkSnapshot,
  PingReading,
  SignalName,
  ThroughputInfo,
} from "./types";

// The brain of the network monitor. Pure: readings go in, a snapshot comes
// out, with no timers or I/O, so it runs the same in the worker and in tests.
//
//   1. clean     drop pings that paid for a new connection or ran during a download
//   2. smooth    fast average (latest changes) and slow average (normal for this connection)
//   3. signals   RTT trend, jitter ratio, failures, fast vs normal, throughput, browser hints
//   4. predict   time until RTT crosses the bad line; probability of degrading soon
//   5. mode      feed it all to the mode machine

const NET_RANK: Record<string, number> = { "slow-2g": 0, "2g": 1, "3g": 2, "4g": 3 };
const LEVEL: Record<Health, number> = { good: 0, fair: 1, bad: 2 };

export class NetworkEngine {
  private fastRtt = new Ewma(SMOOTHING.fastAlpha);
  private slowRtt = new Ewma(SMOOTHING.slowAlpha);
  private fastJitter = new Ewma(SMOOTHING.fastAlpha);
  private slowJitter = new Ewma(SMOOTHING.slowAlpha);
  private lastCleanRtt: number | null = null;
  private clean: { at: number; rtt: number }[] = [];
  private outcomes: { ok: boolean; failure: FailureKind | null }[] = [];
  private consecutiveFailures = 0;
  private lastPingOk = true;
  private history: NetworkSnapshot["history"] = [];

  private throughput: { bps: number; at: number; rttAtMeasure: number | null } | null = null;
  private smoothedBps = new Ewma(0.3);
  private server: { lastMs: number; fast: Ewma; normal: Ewma; errorsInRow: number } | null = null;
  private netInfo: NetInfo | null = null;
  private netInfoDowngradeAt: number | null = null;
  private browserOnline = true;
  private offlineAttempt = 0;

  readonly machine: ModeMachine;
  downloading = false;

  constructor(now: number) {
    this.machine = new ModeMachine(now);
  }

  get mode() {
    return this.machine.mode;
  }

  // ---- inputs ----------------------------------------------------------------

  addPing(reading: PingReading): NetworkSnapshot {
    const now = reading.at;
    this.outcomes.push({ ok: reading.ok, failure: reading.failure });
    if (this.outcomes.length > WINDOWS.failureWindow) this.outcomes.shift();

    if (reading.ok) {
      this.consecutiveFailures = 0;
    } else if (reading.failure !== "server") {
      // A 5xx means the server was reached: a server problem, not a network one.
      this.consecutiveFailures++;
    }
    this.lastPingOk = reading.ok;

    // 1. Clean: only trusted readings feed the averages and the trend.
    if (reading.ok && reading.rtt !== null && !reading.setup && !reading.downloading) {
      this.addCleanRtt(reading.rtt, now);
    }

    this.history.push({ ...reading, fast: this.fastRtt.value, slow: this.slowRtt.value });
    while (this.history.length && this.history[0].at < now - WINDOWS.historyMs) this.history.shift();

    return this.evaluate(now, reading.ok);
  }

  setBrowserOnline(online: boolean, now: number): NetworkSnapshot {
    this.browserOnline = online;
    return this.evaluate(now, null);
  }

  setNetInfo(info: NetInfo | null, now: number) {
    const before = this.netInfo?.effectiveType;
    const after = info?.effectiveType;
    if (before && after && NET_RANK[after] < NET_RANK[before]) this.netInfoDowngradeAt = now;
    this.netInfo = info;
  }

  /** A real response that's big enough to measure bandwidth with. */
  addTransfer(bytes: number, ms: number, at: number) {
    if (bytes < THROUGHPUT.minBytes || ms <= 0) return;
    const bps = (bytes * 8) / (ms / 1000);
    this.throughput = { bps, at, rttAtMeasure: this.fastRtt.value };
    this.smoothedBps.add(bps);
  }

  /** An app request finished. Returns true when the worker should ping right away to confirm. */
  addRequest(r: { ok: boolean; failure: FailureKind | null; serverMs: number | null }): boolean {
    if (r.serverMs !== null || r.failure === "server") {
      this.server ??= { lastMs: r.serverMs ?? 0, fast: new Ewma(0.3), normal: new Ewma(SMOOTHING.slowAlpha), errorsInRow: 0 };
      this.server.errorsInRow = r.failure === "server" ? this.server.errorsInRow + 1 : 0;
    }
    if (this.server && r.serverMs !== null) {
      // Like the RTT baseline: "normal" doesn't learn while the server is
      // struggling, nor from a reply that is itself far slower than normal.
      const normal = this.server.normal.value;
      const outlier = normal !== null && r.serverMs > THRESHOLDS.serverSlow.factor * normal;
      const learn = !this.serverSlow() && !outlier;
      this.server.lastMs = r.serverMs;
      this.server.fast.add(r.serverMs);
      if (learn) this.server.normal.add(r.serverMs);
    }
    return r.failure === "network" || r.failure === "timeout";
  }

  private serverSlow(): boolean {
    if (!this.server) return false;
    if (this.server.errorsInRow >= THRESHOLDS.serverErrorsSlow) return true;
    const fast = this.server.fast.value, normal = this.server.normal.value;
    if (fast === null || normal === null) return false;
    return fast > Math.max(THRESHOLDS.serverSlow.minMs, THRESHOLDS.serverSlow.factor * normal);
  }

  // ---- scheduling --------------------------------------------------------------

  /** How long to wait before the next ping. */
  nextPingDelay(): number {
    const mode = this.machine.mode;
    if (mode === "offline") {
      const steps = PING.offlineBackoffMs;
      return steps[Math.min(this.offlineAttempt++, steps.length - 1)];
    }
    if (!this.lastPingOk) return PING.afterFailureMs;
    if (mode === "normal") {
      const s = this.latest;
      const calm = s && s.health === "good" && s.probability < MODES.cautiousExit;
      return calm ? PING.intervalMs.normal : PING.intervalMs.normalWatchful;
    }
    return PING.intervalMs[mode];
  }

  // ---- evaluation ----------------------------------------------------------------

  private latest: NetworkSnapshot | null = null;

  snapshot(): NetworkSnapshot | null {
    return this.latest;
  }

  private addCleanRtt(rtt: number, at: number) {
    this.clean.push({ at, rtt });
    while (this.clean.length && this.clean[0].at < at - WINDOWS.slopeMs) this.clean.shift();

    // "Normal for this connection" must not learn from a network that's going
    // bad, or the bad line climbs with the RTT and is never reached. So it only
    // learns in normal mode, and not from readings above the fair line while
    // the trend is climbing. A connection that settles at a slower but steady
    // level (flat trend) is still learned, slowly.
    const base = this.slowRtt.value;
    const fairLine = base === null ? Infinity : this.thresholds(base).fair;
    const trend = this.trend(at);
    const climbing = trend !== null && trend.slope >= PREDICTION.minSlopeMsPerSec;
    const learn = this.machine.mode === "normal" && !(rtt > fairLine && climbing);

    this.fastRtt.add(rtt);
    if (learn) this.slowRtt.add(rtt);
    if (this.lastCleanRtt !== null) {
      const change = Math.abs(rtt - this.lastCleanRtt);
      this.fastJitter.add(change);
      if (learn) this.slowJitter.add(change);
    }
    this.lastCleanRtt = rtt;
  }

  /** Bad and fair RTT lines, relative to the connection's normal RTT. */
  private thresholds(base: number | null) {
    const t = THRESHOLDS;
    const bad = base === null ? t.badRtt.minMs : clamp(base * t.badRtt.factor, t.badRtt.minMs, t.badRtt.maxMs);
    const fair = clamp((base ?? 0) * t.fairRtt.factor, t.fairRtt.minMs, bad * t.fairRtt.maxOfBad);
    return { bad, fair };
  }

  /** Line through the clean RTTs of the last ~20 s (x in seconds). */
  private trend(now: number) {
    if (this.clean.length < WINDOWS.slopeMinPoints) return null;
    const t0 = this.clean[0]?.at ?? now;
    return fitLine(this.clean.map((p) => ({ x: (p.at - t0) / 1000, y: p.rtt })));
  }

  /** Forget the short-term picture (after an outage the old readings mean nothing). */
  private resetShortTerm() {
    this.fastRtt.reset();
    this.fastJitter.reset();
    this.lastCleanRtt = null;
    this.clean = [];
    this.outcomes = [];
  }

  private evaluate(now: number, pingOk: boolean | null): NetworkSnapshot {
    const fast = this.fastRtt.value;
    const slow = this.slowRtt.value;
    const base = slow ?? fast;

    // Thresholds relative to what's normal for this connection.
    const t = THRESHOLDS;
    const { bad, fair } = this.thresholds(base);

    // Health right now: the worst of RTT, jitter and failures. Jitter alone
    // can only make it "fair": an erratic connection is unstable (that's the
    // risk score's job, i.e. cautious), not slow (constrained).
    const recentFailures = this.outcomes.filter((o) => !o.ok && o.failure !== "server").length;
    const serverFailures = this.outcomes.filter((o) => o.failure === "server").length;
    const fastJ = this.fastJitter.value;
    const rttLevel: Health = fast === null ? "good" : fast > bad ? "bad" : fast > fair ? "fair" : "good";
    const jitterLevel: Health = fastJ !== null && fastJ > t.jitterFairMs ? "fair" : "good";
    const failLevel: Health = recentFailures >= t.failuresBad ? "bad" : recentFailures >= t.failuresFair ? "fair" : "good";
    const health = [rttLevel, jitterLevel, failLevel].reduce((a, b) => (LEVEL[b] > LEVEL[a] ? b : a));

    // Signal A: RTT trend over the last ~20 s.
    const trend = this.trend(now);

    // Time until bad = distance to the bad line / how fast we're climbing.
    const P = PREDICTION;
    let timeUntilBadSec: number | null = null;
    if (trend && fast !== null && trend.slope >= P.minSlopeMsPerSec) {
      timeUntilBadSec = fast >= bad ? 0 : (bad - fast) / trend.slope;
    }

    // Signal B: jitter now vs normal jitter for this connection.
    const jitterRatio = fastJ === null ? null : fastJ / Math.max(this.slowJitter.value ?? 0, P.jitterFloorMs);
    const fastVsSlow = fast === null ? null : fast / Math.max(slow ?? 0, P.rttFloorMs);

    const throughput = this.throughputInfo(now, fast);

    // Score each signal, then add them up.
    const w = P.weights;
    const ttbBase =
      timeUntilBadSec === null || timeUntilBadSec > P.horizonSec
        ? 0
        : timeUntilBadSec <= P.urgentSec
          ? 1
          : (P.horizonSec - timeUntilBadSec) / (P.horizonSec - P.urgentSec);
    const scores: Record<SignalName, number> = {
      timeUntilBad: w.timeUntilBad * ttbBase * (trend?.r2 ?? 0),
      jitter: jitterRatio === null ? 0 : w.jitter * clamp((jitterRatio - 1) / 4, 0, 1),
      failures: Math.min(w.failures, recentFailures * P.pointsPerFailure),
      fastVsSlow: fastVsSlow === null ? 0 : w.fastVsSlow * clamp(fastVsSlow - 1, 0, 1),
      throughput:
        throughput && throughput.trust !== "unknown" && throughput.bps < THROUGHPUT.fallingRatio * throughput.smoothedBps
          ? w.throughput * (throughput.trust === "fresh" ? 1 : 0.5)
          : 0,
      netInfo:
        this.netInfoDowngradeAt !== null && now - this.netInfoDowngradeAt < P.netInfoWindowMs ? w.netInfo : 0,
    };
    const probability = Math.min(1, Object.values(scores).reduce((a, b) => a + b, 0));

    const change = this.machine.update({
      now,
      pingOk,
      consecutiveFailures: this.consecutiveFailures,
      browserOnline: this.browserOnline,
      health,
      probability,
    });
    if (change?.mode === "recovery") this.resetShortTerm();
    if (change?.mode === "offline") this.offlineAttempt = 0;

    const snapshot: NetworkSnapshot = {
      mode: this.machine.mode,
      modeSince: this.machine.since,
      health,
      probability,
      rtt: { last: this.lastCleanRtt, fast, slow, fairThreshold: fair, badThreshold: bad },
      jitter: { fast: fastJ, slow: this.slowJitter.value, ratio: jitterRatio },
      trend: trend ? { ...trend, points: this.clean.length } : null,
      timeUntilBadSec,
      failures: {
        recent: recentFailures,
        window: this.outcomes.length,
        consecutive: this.consecutiveFailures,
        server: serverFailures,
      },
      throughput,
      server: this.server
        ? {
            lastMs: this.server.lastMs,
            smoothedMs: this.server.fast.value ?? this.server.lastMs,
            normalMs: this.server.normal.value ?? this.server.lastMs,
            errorsInRow: this.server.errorsInRow,
            slow: this.serverSlow(),
          }
        : null,
      netInfo: this.netInfo,
      browserOnline: this.browserOnline,
      scores,
      pingIntervalMs: 0,
      history: this.history,
      modeHistory: this.machine.history,
    };
    this.latest = snapshot;
    return snapshot;
  }

  /** Latest throughput, with how far to trust it given its age (and how RTT moved since). */
  private throughputInfo(now: number, fastRtt: number | null): ThroughputInfo | null {
    if (!this.throughput) return null;
    const ageMs = now - this.throughput.at;
    const rttWorse =
      fastRtt !== null && this.throughput.rttAtMeasure !== null && fastRtt > 2 * Math.max(this.throughput.rttAtMeasure, 1);
    const trust: ThroughputInfo["trust"] =
      ageMs > THROUGHPUT.staleMs ? "unknown" : ageMs > THROUGHPUT.freshMs || rttWorse ? "discounted" : "fresh";
    return {
      bps: this.throughput.bps,
      smoothedBps: this.smoothedBps.value ?? this.throughput.bps,
      ageMs,
      trust,
      rttAtMeasure: this.throughput.rttAtMeasure,
    };
  }
}
