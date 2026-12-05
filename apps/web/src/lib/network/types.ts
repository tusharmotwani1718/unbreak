// Shapes shared by the ping worker (which computes everything) and the page
// (which shows it and feeds the worker what only the page can see).

export type Mode = "normal" | "cautious" | "constrained" | "offline" | "recovery";
export type Health = "good" | "fair" | "bad";

/** Why a request failed. 4xx is our bug, not a network signal, so it's not here. */
export type FailureKind = "network" | "timeout" | "server";

/** One ping, as measured by the worker. */
export type PingReading = {
  /** Wall clock (Date.now()) when the reply arrived or the ping gave up. */
  at: number;
  ok: boolean;
  /** Network round trip in ms, when ok. */
  rtt: number | null;
  failure: FailureKind | null;
  /** The RTT includes connection setup (only possible with stopwatch timing). Not trusted. */
  setup: boolean;
  /** A download was in flight: the RTT may be queued behind it. Not trusted. */
  downloading: boolean;
};

export type SignalName = "timeUntilBad" | "jitter" | "failures" | "fastVsSlow" | "throughput" | "netInfo";

export type NetInfo = {
  effectiveType: string | null;
  rtt: number | null;
  downlinkMbps: number | null;
  saveData: boolean;
};

export type ThroughputInfo = {
  /** Latest measurement, bits per second. */
  bps: number;
  smoothedBps: number;
  ageMs: number;
  trust: "fresh" | "discounted" | "unknown";
  /** Smoothed RTT when it was measured: if RTT got worse since, it's optimistic. */
  rttAtMeasure: number | null;
};

/** Everything the monitor knows, sent to the page after every evaluation. */
export type NetworkSnapshot = {
  mode: Mode;
  /** Wall clock when the current mode started. */
  modeSince: number;
  health: Health;
  /** Chance the network degrades soon, 0..1. */
  probability: number;
  rtt: {
    last: number | null;
    fast: number | null;
    slow: number | null;
    fairThreshold: number;
    badThreshold: number;
  };
  jitter: { fast: number | null; slow: number | null; ratio: number | null };
  trend: { slope: number; r2: number; points: number } | null;
  /** Seconds until RTT crosses the bad line at the current trend; null when not heading there. */
  timeUntilBadSec: number | null;
  failures: { recent: number; window: number; consecutive: number; server: number };
  throughput: ThroughputInfo | null;
  /** App requests' server processing time (from Server-Timing), and whether the server is struggling. */
  server: { lastMs: number; smoothedMs: number; normalMs: number; errorsInRow: number; slow: boolean } | null;
  netInfo: NetInfo | null;
  browserOnline: boolean;
  /** Points each signal contributed to the probability. */
  scores: Record<SignalName, number>;
  pingIntervalMs: number;
  /** Recent pings, for the chart, with the averages at that moment. */
  history: (PingReading & { fast: number | null; slow: number | null })[];
  modeHistory: { mode: Mode; at: number; reason: string }[];
};

/** Page → worker. */
export type ToWorker =
  | { type: "browser-online"; online: boolean }
  | { type: "net-info"; info: NetInfo | null }
  | { type: "downloading"; active: boolean }
  /** A response big enough to measure throughput (from Resource Timing on the page). */
  | { type: "transfer"; bytes: number; ms: number; at: number }
  /** An app request finished (from trackedFetch). */
  | { type: "request"; ok: boolean; failure: FailureKind | null; totalMs: number; serverMs: number | null; at: number };

/** Worker → page. */
export type FromWorker = { type: "snapshot"; snapshot: NetworkSnapshot };
