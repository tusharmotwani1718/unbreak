// The network monitor's background thread (a Web Worker). It runs the ping
// loop and the whole engine here, so a busy page (rendering, scripts) can't
// delay noticing a ping reply and inflate the RTT.
//
// Each ping's RTT comes from the browser's own timing record of the request
// (Resource Timing): responseStart − requestStart. That is the network round
// trip only, without time spent queueing inside the browser or in the service
// worker, and it shows whether the ping had to open a new connection (its RTT
// then includes the TCP handshake and is flagged as a setup reading).

import { PING } from "./config";
import { NetworkEngine } from "./engine";
import type { FromWorker, NetworkSnapshot, PingReading, ToWorker } from "./types";

// Typed loosely on purpose: the app's TypeScript uses the DOM lib, not the worker one.
const worker = self as unknown as {
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
  postMessage(message: FromWorker): void;
  location: { origin: string };
};

const engine = new NetworkEngine(Date.now());
// Unique per page load; with the counter and time it makes every ping URL unique (no cache can answer it).
const run = Math.random().toString(36).slice(2, 8);
let count = 0;
let inFlight = false;
let timer: ReturnType<typeof setTimeout> | undefined;

async function ping(): Promise<PingReading> {
  const n = ++count;
  const url = `${worker.location.origin}/api/ping?r=${run}&n=${n}&t=${Date.now()}`;
  const downloading = engine.downloading;
  const started = performance.now();
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(PING.timeoutMs) });
    await response.arrayBuffer(); // the timing record is complete once the body is done
    const stopwatch = performance.now() - started;

    const entry = performance.getEntriesByName(url).at(-1) as PerformanceResourceTiming | undefined;
    performance.clearResourceTimings(); // only pings live here; keep the buffer from filling up
    const precise = entry !== undefined && entry.requestStart > 0 && entry.responseStart > 0;
    const rtt = precise ? entry.responseStart - entry.requestStart : stopwatch;
    // A ping on a new connection pays for DNS/TCP/TLS setup first. The precise
    // RTT starts at requestStart, which is AFTER that setup, so it stays clean.
    // Only a stopwatch reading includes the setup: then it can't be trusted.
    const newConnection = n === 1 || (entry !== undefined && entry.connectEnd > entry.connectStart);
    const setup = !precise && newConnection;

    if (response.status >= 500) return { at: Date.now(), ok: false, rtt: null, failure: "server", setup, downloading };
    return { at: Date.now(), ok: true, rtt, failure: null, setup, downloading };
  } catch (error) {
    performance.clearResourceTimings();
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    return { at: Date.now(), ok: false, rtt: null, failure: timedOut ? "timeout" : "network", setup: false, downloading };
  }
}

/** Ping now (unless one is already on its way), then schedule the next. */
async function tick() {
  if (inFlight) return;
  inFlight = true;
  clearTimeout(timer);
  const reading = await ping();
  inFlight = false;
  publish(engine.addPing(reading));
}

function publish(snapshot: NetworkSnapshot) {
  clearTimeout(timer);
  const delay = engine.nextPingDelay();
  snapshot.pingIntervalMs = delay;
  worker.postMessage({ type: "snapshot", snapshot });
  timer = setTimeout(tick, delay);
}

worker.onmessage = ({ data }) => {
  const now = Date.now();
  switch (data.type) {
    case "browser-online":
      if (data.online) {
        // Not trusted on its own (the router may be up with no internet): check with a ping now.
        engine.setBrowserOnline(true, now);
        void tick();
      } else {
        // Trusted: the device really lost its connection.
        const snapshot = engine.setBrowserOnline(false, now);
        if (!inFlight) publish(snapshot);
      }
      break;
    case "net-info":
      engine.setNetInfo(data.info, now);
      break;
    case "downloading":
      engine.downloading = data.active;
      break;
    case "transfer":
      engine.addTransfer(data.bytes, data.ms, data.at);
      break;
    case "request":
      // A real request couldn't reach the server: confirm with a ping right away.
      if (engine.addRequest(data)) void tick();
      break;
  }
};

void tick();
