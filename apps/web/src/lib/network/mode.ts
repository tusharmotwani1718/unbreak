import { MODES, THRESHOLDS } from "./config";
import type { Health, Mode } from "./types";

// The five modes and how the app moves between them. The app is in exactly
// one mode at a time. Entering a worse mode needs a couple of readings in a
// row, and stepping back down needs calm for a while, so one noisy ping never
// flips the badge.
//
//   any ──(2 failed pings / browser offline)──▶ offline
//   offline ──(a ping gets through)──▶ recovery
//   recovery ──(5 good pings)──▶ normal | cautious | constrained
//   normal ──(risk ≥ 0.5 twice)──▶ cautious ──(risk < 0.25 for 10 s)──▶ normal
//   normal | cautious ──(health bad twice)──▶ constrained
//   constrained ──(health good for 10 s)──▶ normal | cautious

export type ModeInput = {
  /** Wall clock, ms. */
  now: number;
  /** Result of the ping behind this update; null for an update without one (a browser event). */
  pingOk: boolean | null;
  consecutiveFailures: number;
  browserOnline: boolean;
  health: Health;
  probability: number;
};

export type ModeChange = { mode: Mode; at: number; reason: string };

export class ModeMachine {
  mode: Mode = "normal";
  since: number;
  readonly history: ModeChange[] = [];

  private badStreak = 0;
  private riskStreak = 0;
  private calmSince: number | null = null;
  private recoveryOks = 0;

  constructor(now: number) {
    this.since = now;
    this.history.push({ mode: "normal", at: now, reason: "start" });
  }

  /** Feed one update. Returns the change, if the mode changed. */
  update(input: ModeInput): ModeChange | null {
    if (!input.browserOnline) return this.go("offline", input.now, "browser reports no connection");
    if (input.consecutiveFailures >= THRESHOLDS.offlineAfterFailures) {
      return this.go("offline", input.now, `${input.consecutiveFailures} pings failed in a row`);
    }

    switch (this.mode) {
      case "offline":
        return input.pingOk ? this.go("recovery", input.now, "a ping got through") : null;

      case "recovery":
        if (input.pingOk) this.recoveryOks++;
        if (this.recoveryOks < MODES.recoveryPings) return null;
        if (input.health === "bad") return this.go("constrained", input.now, "back, but the connection is poor");
        if (input.probability >= MODES.cautiousEnter) return this.go("cautious", input.now, "back, but it looks unstable");
        return this.go("normal", input.now, "back and stable");

      default:
        return this.steady(input);
    }
  }

  /** normal / cautious / constrained: only pings move these. */
  private steady(input: ModeInput): ModeChange | null {
    if (input.pingOk === null) return null;
    this.badStreak = input.health === "bad" ? this.badStreak + 1 : 0;
    this.riskStreak = input.probability >= MODES.cautiousEnter ? this.riskStreak + 1 : 0;

    if (this.mode !== "constrained" && this.badStreak >= MODES.enterAfter) {
      return this.go("constrained", input.now, "connection is poor");
    }

    if (this.mode === "normal") {
      return this.riskStreak >= MODES.enterAfter
        ? this.go("cautious", input.now, `degradation likely (${Math.round(input.probability * 100)}%)`)
        : null;
    }

    if (this.mode === "cautious") {
      const calm = input.probability < MODES.cautiousExit;
      return this.calmFor(calm, input.now) ? this.go("normal", input.now, "risk stayed low") : null;
    }

    // constrained
    const calm = input.health === "good";
    if (!this.calmFor(calm, input.now)) return null;
    return input.probability >= MODES.cautiousEnter
      ? this.go("cautious", input.now, "connection is better, but still at risk")
      : this.go("normal", input.now, "connection is good again");
  }

  /** Track how long `calm` has held; true once it has for MODES.calmForMs. */
  private calmFor(calm: boolean, now: number) {
    if (!calm) {
      this.calmSince = null;
      return false;
    }
    this.calmSince ??= now;
    return now - this.calmSince >= MODES.calmForMs;
  }

  private go(mode: Mode, now: number, reason: string): ModeChange | null {
    if (mode === this.mode) return null;
    this.mode = mode;
    this.since = now;
    this.badStreak = 0;
    this.riskStreak = 0;
    this.calmSince = null;
    this.recoveryOks = 0;
    const change = { mode, at: now, reason };
    this.history.push(change);
    if (this.history.length > 30) this.history.shift();
    return change;
  }
}
