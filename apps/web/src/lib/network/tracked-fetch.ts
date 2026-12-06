import { networkMonitor } from "./monitor";
import type { FailureKind } from "./types";

// Source 5: our fetch wrapper. App requests go through it so every outcome is
// timed and classified, because the right reaction differs:
//
//   rejected ("network error")  couldn't reach the server     network problem
//   timed out (our abort)       too slow or lost              network problem
//   5xx                         reached the server, struggling server problem, not network
//   4xx                         our request was wrong         a bug: ignored for prediction
//   cancelled (caller's signal) we changed our mind           ignored (e.g. a stopped image upgrade)
//
// Streaming progress for big downloads comes with the lobby (step 7).

export type FetchOutcome = "ok" | FailureKind | "client" | "cancelled";

export type TrackedResponse = {
  /** Null when no response arrived (network error or timeout). */
  response: Response | null;
  outcome: FetchOutcome;
  /** Until the response headers arrived. */
  totalMs: number;
  /** Server processing time from the Server-Timing header, if sent. */
  serverMs: number | null;
};

/** Reads `app;dur=12.3` from a Server-Timing header. */
function serverTiming(header: string | null): number | null {
  const match = header?.match(/dur=([\d.]+)/);
  return match ? Number(match[1]) : null;
}

export async function trackedFetch(
  url: string,
  init: RequestInit & { timeoutMs: number },
): Promise<TrackedResponse> {
  const { timeoutMs, ...rest } = init;
  const started = performance.now();
  let result: TrackedResponse;
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = rest.signal ? AbortSignal.any([rest.signal, timeout]) : timeout;
    const response = await fetch(url, { ...rest, signal });
    result = {
      response,
      outcome: response.status >= 500 ? "server" : response.status >= 400 ? "client" : "ok",
      totalMs: performance.now() - started,
      serverMs: serverTiming(response.headers.get("Server-Timing")),
    };
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    const cancelled = !timedOut && rest.signal?.aborted === true;
    result = {
      response: null,
      outcome: cancelled ? "cancelled" : timedOut ? "timeout" : "network",
      totalMs: performance.now() - started,
      serverMs: null,
    };
  }

  if (result.outcome !== "client" && result.outcome !== "cancelled") {
    networkMonitor.report({
      type: "request",
      ok: result.outcome === "ok",
      failure: result.outcome === "ok" ? null : (result.outcome as FailureKind),
      totalMs: result.totalMs,
      serverMs: result.serverMs,
      at: Date.now(),
    });
  }
  return result;
}
