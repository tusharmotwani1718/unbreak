// Every tunable number of the network monitor, in one place. Step 10 tunes
// these against Toxiproxy scenarios.

export const PING = {
  /** A ping slower than this counts as failed (a dying network can hang 30 s+). */
  timeoutMs: 3_000,
  /** Ping interval per mode. */
  intervalMs: {
    normal: 5_000,
    /** Normal mode, but health is only fair or the network is worsening. */
    normalWatchful: 2_000,
    cautious: 2_000,
    constrained: 1_500,
    recovery: 1_000,
  },
  /** Offline: back off, just to notice when the network returns. */
  offlineBackoffMs: [2_000, 4_000, 8_000, 15_000],
  /** After a single failed ping, check again quickly instead of waiting a full interval. */
  afterFailureMs: 1_000,
};

export const SMOOTHING = {
  /** Fast average: follows the latest changes. */
  fastAlpha: 0.6,
  /** Slow average: what's normal for this connection. Frozen while degraded. */
  slowAlpha: 0.05,
};

export const WINDOWS = {
  /** RTT readings used to fit the trend line. */
  slopeMs: 20_000,
  /** Fewest clean readings before a trend line means anything. */
  slopeMinPoints: 3,
  /** Pings counted for the failure rate. */
  failureWindow: 10,
  /** History kept for the debug chart. */
  historyMs: 90_000,
};

export const THRESHOLDS = {
  /** Bad RTT = 3 × normal RTT, but never below 400 ms or above 1500 ms. */
  badRtt: { factor: 3, minMs: 400, maxMs: 1_500 },
  /** Fair RTT = 1.5 × normal RTT, at least 150 ms, at most 75% of the bad line. */
  fairRtt: { factor: 1.5, minMs: 150, maxOfBad: 0.75 },
  /**
   * Jitter (average change between consecutive pings). Above this, health is
   * "fair". Jitter never makes health "bad" by itself: erratic means unstable
   * (the risk score's jitter signal, i.e. cautious), not slow (constrained).
   */
  jitterFairMs: 30,
  /** Failed pings in the last WINDOWS.failureWindow. */
  failuresFair: 1,
  failuresBad: 3,
  /** Failed pings in a row that mean offline. */
  offlineAfterFailures: 2,
  /** Throughput, bits per second (only matters for downloads). */
  throughputFairBps: 1_000_000,
  throughputBadBps: 250_000,
  /**
   * Server processing time (Server-Timing) that counts as a slow server:
   * over 2 × its own normal and over 1.5 s. Relative, because a remote
   * database makes 400–800 ms perfectly normal for us.
   */
  serverSlow: { factor: 2, minMs: 1_500 },
  /** 5xx replies to app requests in a row that also mean a struggling server. */
  serverErrorsSlow: 2,
};

export const PREDICTION = {
  /** A trend flatter than this (ms of RTT per second) is noise. */
  minSlopeMsPerSec: 5,
  /** "Time until bad" beyond this is not urgent. */
  horizonSec: 60,
  /** Within this, a strong warning. */
  urgentSec: 15,
  /** Floors for ratios, so a 2 ms localhost connection doesn't turn noise into 5× ratios. */
  rttFloorMs: 50,
  jitterFloorMs: 10,
  /** Max points per signal; the probability is their sum, capped at 1. */
  weights: {
    timeUntilBad: 0.45,
    jitter: 0.25,
    failures: 0.3,
    fastVsSlow: 0.15,
    throughput: 0.1,
    netInfo: 0.05,
  },
  /** Points per failed ping in the window. */
  pointsPerFailure: 0.1,
  /** A Network Information downgrade counts for this long. */
  netInfoWindowMs: 30_000,
};

export const THROUGHPUT = {
  /** Responses smaller than this say nothing about bandwidth. */
  minBytes: 32 * 1024,
  /** Age bands for trusting a measurement. */
  freshMs: 10_000,
  staleMs: 60_000,
  /** "Falling": the latest reading is below this share of the smoothed one. */
  fallingRatio: 0.5,
};

export const MODES = {
  /** Readings in a row needed to enter cautious / constrained. */
  enterAfter: 2,
  /** Cautious: enter at this probability... */
  cautiousEnter: 0.5,
  /** ...and leave once it stays below this for MODES.calmForMs. */
  cautiousExit: 0.25,
  /** How long things must stay calm before stepping down a mode. */
  calmForMs: 10_000,
  /** Successful pings in recovery before deciding where to go. */
  recoveryPings: 5,
};
