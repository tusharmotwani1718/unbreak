import type { Mode, ThroughputInfo } from "@/lib/network/types";

// Step 9: "may we fetch high-res images right now, and how big?" From the mode table:
//
//   normal        yes, in the background, one image at a time
//   cautious      no: an outage is predicted, stop upgrades (low-res first)
//   recovery      no: wait until the connection has proven itself again
//   constrained   no: low-res only
//   offline       no: only what's on the device
//
// and even in normal mode, not when the student turned data-saver on or the
// server is struggling. With a trusted bandwidth reading, only images that
// download within a few seconds: small diagrams still upgrade on a slow link,
// big photos don't. (A long download also blinds the network monitor, whose
// pings are distrusted while one runs, so upgrades are kept short.) With no
// reading yet, the first download measures one, and is cut short if it turns
// out slow (abortAfterSeconds, enforced by the downloader).

export const UPGRADE = {
  /** Only start images expected to download within this. */
  maxSeconds: 5,
  /** Cancel an upgrade projected (or taking) longer than this. */
  abortAfterSeconds: 8,
  /** A 10-60 s old bandwidth reading is trusted at this share of its value. */
  discountedShare: 0.5,
  /** Below this budget nothing useful fits: don't bother. */
  minBytes: 8 * 1024,
};

export type UpgradeInput = {
  mode: Mode | null;
  saveData: boolean;
  serverSlow: boolean;
  throughput: ThroughputInfo | null;
};

/** maxBytes: largest high-res file worth starting now; null = no limit known. */
export type UpgradeDecision = { allowed: boolean; maxBytes: number | null; reason: string };

const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;
const rate = (bps: number) => (bps >= 1e6 ? `${(bps / 1e6).toFixed(1)} Mbps` : `${Math.round(bps / 1e3)} kbps`);

export function decideUpgrade(i: UpgradeInput): UpgradeDecision {
  const no = (reason: string): UpgradeDecision => ({ allowed: false, maxBytes: 0, reason });
  if (i.mode === null) return no("measuring the network first");
  if (i.mode === "offline") return no("offline: images from the device only");
  if (i.mode === "cautious") return no("cautious: upgrades stopped, outage predicted");
  if (i.mode === "recovery") return no("recovering: waiting for a stable connection");
  if (i.mode === "constrained") return no("constrained: low-res only");
  if (i.saveData) return no("data saver is on");
  if (i.serverSlow) return no("server is slow");

  const t = i.throughput;
  if (t && t.trust !== "unknown") {
    const bps = t.trust === "fresh" ? t.bps : t.bps * UPGRADE.discountedShare;
    const maxBytes = Math.floor((bps / 8) * UPGRADE.maxSeconds);
    if (maxBytes < UPGRADE.minBytes) return no(`too slow (${rate(bps)})`);
    return { allowed: true, maxBytes, reason: `normal: images up to ${kb(maxBytes)} (${rate(bps)})` };
  }
  return { allowed: true, maxBytes: null, reason: "normal: bandwidth unknown, the first download measures it" };
}
