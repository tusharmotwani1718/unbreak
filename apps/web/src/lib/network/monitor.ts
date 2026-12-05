import { THROUGHPUT } from "./config";
import type { FromWorker, NetInfo, NetworkSnapshot, ToWorker } from "./types";

// The page side of the network monitor. It owns the worker, forwards what only
// the page can see (browser online/offline events, the Network Information
// API, the timing of the page's own downloads, app request outcomes) and hands
// the worker's snapshots to React.

/** navigator.connection (Network Information API, Chromium only): rounded hints, never the main signal. */
type Connection = EventTarget & {
  effectiveType?: string;
  rtt?: number;
  downlink?: number;
  saveData?: boolean;
};

function readConnection(c: Connection): NetInfo {
  return {
    effectiveType: c.effectiveType ?? null,
    rtt: c.rtt ?? null,
    downlinkMbps: c.downlink ?? null,
    saveData: Boolean(c.saveData),
  };
}

class NetworkMonitor {
  private worker: Worker | null = null;
  private users = 0;
  private snapshot: NetworkSnapshot | null = null;
  private listeners = new Set<() => void>();
  private teardown: (() => void)[] = [];
  private downloads = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  /** Start monitoring while at least one caller holds it. Returns the release function. */
  acquire(): () => void {
    if (++this.users === 1) this.start();
    return () => {
      if (--this.users === 0) this.stop();
    };
  }

  /** Tell the worker something happened (no-op when not running). */
  report(message: ToWorker) {
    this.worker?.postMessage(message);
  }

  /** A large download began/ended: pings during it are flagged as untrustworthy. (Used from step 7.) */
  downloadStarted() {
    if (++this.downloads === 1) this.report({ type: "downloading", active: true });
  }
  downloadEnded() {
    if (--this.downloads === 0) this.report({ type: "downloading", active: false });
  }

  private start() {
    const worker = new Worker(new URL("./network.worker.ts", import.meta.url), {
      type: "module",
      name: "unbreak-network",
    });
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      this.snapshot = data.snapshot;
      this.listeners.forEach((l) => l());
    };
    this.worker = worker;

    // Source 1: browser online/offline events.
    const online = () => this.report({ type: "browser-online", online: true });
    const offline = () => this.report({ type: "browser-online", online: false });
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    if (!navigator.onLine) offline();
    this.teardown.push(() => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    });

    // Source 2: Network Information API hints.
    const connection = (navigator as Navigator & { connection?: Connection }).connection;
    if (connection) {
      const push = () => this.report({ type: "net-info", info: readConnection(connection) });
      push();
      connection.addEventListener("change", push);
      this.teardown.push(() => connection.removeEventListener("change", push));
    }

    // Source 4: passive throughput from the page's own responses (Resource Timing).
    const observer = new PerformanceObserver((list) => {
      const swControlled = Boolean(navigator.serviceWorker?.controller);
      for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
        // Files the service worker serves from its cache never crossed the network.
        if (swControlled && new URL(entry.name).pathname.startsWith("/_next/static/")) continue;
        const ms = entry.responseEnd - entry.responseStart; // delivery only; waiting excluded
        if (entry.transferSize < THROUGHPUT.minBytes || ms <= 0) continue;
        this.report({ type: "transfer", bytes: entry.transferSize, ms, at: Date.now() });
      }
    });
    observer.observe({ type: "resource" });
    this.teardown.push(() => observer.disconnect());
  }

  private stop() {
    this.teardown.forEach((fn) => fn());
    this.teardown = [];
    this.worker?.terminate();
    this.worker = null;
    this.snapshot = null;
    this.listeners.forEach((l) => l());
  }
}

export const networkMonitor = new NetworkMonitor();
