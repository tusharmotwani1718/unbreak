import type { LabStep, Scenario } from "./scenarios";
import type { Toxiproxy } from "./toxiproxy";

// Plays a scenario, step by step (step 10). Shared by the lab API (in the app
// server), the CLI and the e2e suite; only "how to set the server delay"
// differs between them, so that's passed in.

export type RunLogEntry = { at: number; note: string };

export type RunState = {
  scenario: string | null;
  startedAt: number | null;
  /** Running steps, holding the final conditions (hold scenarios), or idle. */
  phase: "idle" | "running" | "holding";
  log: RunLogEntry[];
  error: string | null;
};

export type RunnerDeps = {
  toxiproxy: Toxiproxy;
  setServerDelay: (ms: number) => Promise<void> | void;
  onChange?: (state: RunState) => void;
};

const IDLE: RunState = { scenario: null, startedAt: null, phase: "idle", log: [], error: null };

export class ScenarioRunner {
  private state: RunState = IDLE;
  private abort: AbortController | null = null;
  private done: Promise<void> | null = null;

  constructor(private readonly deps: RunnerDeps) {}

  getState = () => this.state;

  private set(patch: Partial<RunState>) {
    this.state = { ...this.state, ...patch };
    this.deps.onChange?.(this.state);
  }

  private note(note: string) {
    this.set({ log: [...this.state.log, { at: Date.now(), note }].slice(-100) });
  }

  /** Stop whatever runs, restore the network, then play this scenario (resolves when its steps are done). */
  async run(scenario: Scenario): Promise<void> {
    await this.stop();
    const abort = new AbortController();
    this.abort = abort;
    this.set({ scenario: scenario.id, startedAt: Date.now(), phase: "running", log: [], error: null });
    this.note(`${scenario.title} started`);
    this.done = this.play(scenario, abort.signal);
    return this.done;
  }

  private async play(scenario: Scenario, signal: AbortSignal) {
    try {
      for (const step of scenario.steps) {
        if (signal.aborted) return;
        await this.step(step, signal);
      }
      if (signal.aborted) return;
      if (scenario.hold) {
        this.set({ phase: "holding" });
        this.note("holding these conditions until reset");
      } else {
        await this.restore();
        this.set({ phase: "idle" });
        this.note(`${scenario.title} finished, network restored`);
      }
    } catch (error) {
      this.set({ phase: "idle", error: error instanceof Error ? error.message : String(error) });
      await this.restore().catch(() => {});
    }
  }

  private async step(step: LabStep, signal: AbortSignal) {
    const { toxiproxy } = this.deps;
    switch (step.do) {
      case "wait":
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, step.seconds * 1000);
          signal.addEventListener("abort", () => {
            clearTimeout(timer);
            resolve();
          });
        });
        return;
      case "toxic":
        await toxiproxy.setToxic(step.name, step.type, step.attributes);
        break;
      case "remove":
        await toxiproxy.removeToxic(step.name);
        break;
      case "link":
        await toxiproxy.setLink(step.up);
        break;
      case "serverDelay":
        await this.deps.setServerDelay(step.ms);
        break;
    }
    this.note(step.note);
  }

  private async restore() {
    await this.deps.toxiproxy.reset();
    await this.deps.setServerDelay(0);
  }

  /** Stop the current scenario (if any) and restore the network. */
  async stop() {
    const running = this.state.phase !== "idle";
    this.abort?.abort();
    await this.done?.catch(() => {});
    this.abort = null;
    this.done = null;
    await this.restore();
    if (running) {
      this.note("stopped, network restored");
      this.set({ phase: "idle" });
    }
  }
}
