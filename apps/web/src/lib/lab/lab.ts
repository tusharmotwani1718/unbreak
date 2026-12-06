import "server-only";
import { ScenarioRunner } from "./runner";
import { serverDelayMs, setServerDelayMs } from "./server-delay";
import { Toxiproxy } from "./toxiproxy";

// The network lab inside the app server (step 10): development and demos
// only. Off unless NETWORK_LAB=1. It drives the Toxiproxy proxy in front of
// the app (TOXIPROXY_PROXY, default "web") and the app's slow-server switch.

export const labEnabled = () => process.env.NETWORK_LAB === "1";

export const labToxiproxy = () =>
  new Toxiproxy(process.env.TOXIPROXY_URL || "http://localhost:8474", process.env.TOXIPROXY_PROXY || "web");

const store = globalThis as typeof globalThis & { __unbreakLabRunner?: ScenarioRunner };

/** One runner per server process (kept on globalThis, so every route sees the same one). */
export function labRunner(): ScenarioRunner {
  store.__unbreakLabRunner ??= new ScenarioRunner({ toxiproxy: labToxiproxy(), setServerDelay: setServerDelayMs });
  return store.__unbreakLabRunner;
}

export { serverDelayMs };
