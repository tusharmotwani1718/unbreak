// Network scenarios for the demo and the proof (step 10). One list, used by
// the network lab panel (dashboard), the CLI (bun run scenario <id>) and the
// e2e suite. A scenario is a list of steps run in order: toxics on the
// Toxiproxy proxy in front of the app, the link up/down, and the app's own
// "slow server" switch (Toxiproxy can't slow the server without slowing the
// pings too).
//
// Toxics change in steps several seconds apart: updating a toxic makes
// Toxiproxy release the responses it was holding back, so rapid changes
// would look like a better network than intended.

export type ToxicType = "latency" | "bandwidth";

export type LabStep =
  | { do: "toxic"; name: string; type: ToxicType; attributes: Record<string, number>; note: string }
  | { do: "remove"; name: string; note: string }
  | { do: "link"; up: boolean; note: string }
  | { do: "serverDelay"; ms: number; note: string }
  | { do: "wait"; seconds: number };

export type Scenario = {
  id: string;
  title: string;
  description: string;
  /** What to watch for. */
  shows: string;
  /** Leave the conditions in place at the end (until reset), instead of restoring the network. */
  hold: boolean;
  steps: LabStep[];
};

const ramp = (to: number, by: number, everySec: number): LabStep[] =>
  Array.from({ length: Math.round(to / by) }, (_, i) => [
    { do: "wait", seconds: everySec } as LabStep,
    { do: "toxic", name: "latency", type: "latency", attributes: { latency: (i + 1) * by, jitter: 0 }, note: `latency ${(i + 1) * by} ms` } as LabStep,
  ]).flat();

export const SCENARIOS: Scenario[] = [
  {
    id: "baseline",
    title: "Baseline",
    description: "No toxics: a good network.",
    shows: "Answers sync within a second, images upgrade to HD.",
    hold: true,
    steps: [],
  },
  {
    id: "tunnel",
    title: "Tunnel",
    description: "Latency climbs 100 ms every 4 s to 900 ms, then the connection drops for 30 s, then comes back.",
    shows: "Cautious before the outage, next section's key prefetched, answering offline, recovery flush.",
    hold: false,
    steps: [
      { do: "toxic", name: "latency", type: "latency", attributes: { latency: 0, jitter: 0 }, note: "latency toxic added" },
      ...ramp(900, 100, 4),
      { do: "wait", seconds: 4 },
      { do: "link", up: false, note: "connection lost" },
      { do: "wait", seconds: 30 },
      { do: "remove", name: "latency", note: "latency back to normal" },
      { do: "link", up: true, note: "connection back" },
      { do: "wait", seconds: 15 },
    ],
  },
  {
    id: "outage",
    title: "Sudden outage",
    description: "The connection drops for 45 s with no warning.",
    shows: "Answers saved on the device, the next section still opens if its key was fetched near the end, everything arrives after.",
    hold: false,
    steps: [
      { do: "link", up: false, note: "connection lost" },
      { do: "wait", seconds: 45 },
      { do: "link", up: true, note: "connection back" },
      { do: "wait", seconds: 15 },
    ],
  },
  {
    id: "flaky",
    title: "Flaky Wi-Fi",
    description: "150 ms latency with 300 ms jitter, and three 3-second drops.",
    shows: "The mode doesn't flap back and forth; nothing is lost across the drops.",
    hold: false,
    steps: [
      { do: "toxic", name: "latency", type: "latency", attributes: { latency: 150, jitter: 300 }, note: "jittery link (150 ± 300 ms)" },
      ...[1, 2, 3].flatMap((n): LabStep[] => [
        { do: "wait", seconds: 12 },
        { do: "link", up: false, note: `drop ${n}` },
        { do: "wait", seconds: 3 },
        { do: "link", up: true, note: `back after drop ${n}` },
      ]),
      { do: "wait", seconds: 12 },
      { do: "remove", name: "latency", note: "jitter gone" },
      { do: "wait", seconds: 10 },
    ],
  },
  {
    id: "narrow",
    title: "Narrow link",
    description: "25 KB/s and 400 ms latency, like a weak 2G signal. Stays until reset.",
    shows: "Constrained mode: answers batched every 15 s (gzipped when large), low-res images only, upgrades cut short.",
    hold: true,
    steps: [
      { do: "toxic", name: "latency", type: "latency", attributes: { latency: 400, jitter: 0 }, note: "latency 400 ms" },
      { do: "wait", seconds: 2 },
      { do: "toxic", name: "bandwidth", type: "bandwidth", attributes: { rate: 25 }, note: "bandwidth 25 KB/s" },
    ],
  },
  {
    id: "server-slow",
    title: "Server struggling",
    description: "The network is fine, but the server takes 2.5 s per sync. Stays until reset.",
    shows: "Told apart from a bad network: 'server slow', batches every 15 s, pings still fast.",
    hold: true,
    steps: [{ do: "serverDelay", ms: 2_500, note: "server delay 2.5 s per sync" }],
  },
];

export const scenarioById = (id: string) => SCENARIOS.find((s) => s.id === id);

/** Total length of a scenario, seconds (waits only). */
export const scenarioSeconds = (s: Scenario) =>
  s.steps.reduce((n, step) => n + (step.do === "wait" ? step.seconds : 0), 0);
