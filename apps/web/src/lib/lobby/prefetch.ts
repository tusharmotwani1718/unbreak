import type { Mode } from "@/lib/network/types";

// Step 8: "is the next section worth asking for?" Two predictions meet here:
//   - the network's (step 5): the mode, and seconds until RTT turns bad
//   - the student's (here): seconds until they reach the next section
// and decide whether to fetch the next section's key ahead of time (32 bytes;
// its box is normally on the device already from the lobby).

export const PREFETCH = {
  /** Assumed seconds per question until the student has answered a couple. */
  defaultSecPerQuestion: 45,
  /** Gaps shorter than this are corrections (changing an answer), not pace... */
  minGapSec: 3,
  /** ...and longer than this are breaks. */
  maxGapSec: 600,
  /** Near the end of a section: the next one is due within this many seconds... */
  nearEtaSec: 60,
  /** ...or at least this share of the section is answered. */
  nearShare: 0.75,
};

/** Seconds per answer: the median gap between this attempt's answers (device clock). */
export function paceSec(answerTimesMs: number[]): number {
  const gaps: number[] = [];
  for (let i = 1; i < answerTimesMs.length; i++) {
    const gap = (answerTimesMs[i] - answerTimesMs[i - 1]) / 1000;
    if (gap >= PREFETCH.minGapSec && gap <= PREFETCH.maxGapSec) gaps.push(gap);
  }
  if (gaps.length === 0) return PREFETCH.defaultSecPerQuestion;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  return gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
}

export type PrefetchInput = {
  mode: Mode | null;
  /** There is a section after the current one. */
  hasNext: boolean;
  /** Its key is already on the device. */
  haveNextKey: boolean;
  /** Questions in the current section, and how many are answered. */
  total: number;
  answered: number;
  paceSec: number;
  /** From the network monitor; null when RTT isn't heading for the bad line. */
  timeUntilBadSec: number | null;
};

export type PrefetchDecision = {
  fetch: boolean;
  /** Why, in words (debug panel). */
  reason: string;
  /** Seconds until the student likely reaches the next section. */
  etaSec: number;
};

export function decidePrefetch(i: PrefetchInput): PrefetchDecision {
  const etaSec = Math.max(0, i.total - i.answered) * i.paceSec;
  const eta = `next section in ~${Math.round(etaSec)}s`;
  const no = (reason: string): PrefetchDecision => ({ fetch: false, reason, etaSec });
  const yes = (reason: string): PrefetchDecision => ({ fetch: true, reason, etaSec });

  if (!i.hasNext) return no("last section");
  if (i.haveNextKey) return no("next key already on this device");
  if (i.mode === "offline") return no("offline: can't ask now");

  if (i.mode === "cautious") {
    const when = i.timeUntilBadSec === null ? "" : ` in ~${Math.round(i.timeUntilBadSec)}s`;
    return yes(`cautious: outage predicted${when}, ${eta}`);
  }
  if (i.mode === "constrained") return yes(`constrained: the link may drop, ${eta}`);

  const share = i.total ? i.answered / i.total : 0;
  if (etaSec <= PREFETCH.nearEtaSec || share >= PREFETCH.nearShare) {
    return yes(`near the end of the section (${Math.round(share * 100)}% answered, ${eta})`);
  }
  return no(`not needed yet (${eta})`);
}
