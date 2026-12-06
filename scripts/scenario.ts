// Play a network scenario on the Toxiproxy proxy in front of the app (step 10).
//
//   bun run scenario            list the scenarios
//   bun run scenario tunnel     play one (Ctrl+C stops it and restores the network)
//   bun run scenario reset      remove every toxic, link up, server delay 0
//
// Same scenarios as the dashboard's network lab (apps/web/src/lib/lab/scenarios.ts).
// The "server-slow" scenario changes the app's own delay through its lab API,
// which needs NETWORK_LAB=1 and LAB_TOKEN in apps/web/.env.local.
import { ScenarioRunner } from "../apps/web/src/lib/lab/runner";
import { scenarioById, scenarioSeconds, SCENARIOS } from "../apps/web/src/lib/lab/scenarios";
import { Toxiproxy } from "../apps/web/src/lib/lab/toxiproxy";

const TOXIPROXY_URL = process.env.TOXIPROXY_URL || "http://localhost:8474";
const PROXY = process.env.TOXIPROXY_PROXY || "web";
// Straight to the app, not through the proxy (whose toxics this script sets).
const APP_URL = process.env.APP_URL || "http://localhost:3000";

async function setServerDelay(ms: number) {
  const response = await fetch(`${APP_URL}/api/lab`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.LAB_TOKEN ?? ""}` },
    body: JSON.stringify({ action: "serverDelay", ms }),
  }).catch(() => null);
  if (!response?.ok && ms > 0) {
    throw new Error(`couldn't set the server delay at ${APP_URL}/api/lab (is NETWORK_LAB=1 and LAB_TOKEN set, and the app running?)`);
  }
}

const arg = process.argv[2];
const toxiproxy = new Toxiproxy(TOXIPROXY_URL, PROXY);
const started = Date.now();
const runner = new ScenarioRunner({
  toxiproxy,
  setServerDelay,
  onChange: (state) => {
    const last = state.log.at(-1);
    if (last && last.at >= started && last !== printed) {
      printed = last;
      console.log(`  +${String(Math.round((last.at - started) / 1000)).padStart(3)}s  ${last.note}`);
    }
    if (state.error) console.error(`  error: ${state.error}`);
  },
});
let printed: { at: number; note: string } | undefined;

if (!arg || arg === "list") {
  console.log(`Scenarios (proxy "${PROXY}" at ${TOXIPROXY_URL}):\n`);
  for (const s of SCENARIOS) {
    console.log(`  ${s.id.padEnd(12)} ${s.title}${s.hold ? " (until reset)" : ` (~${scenarioSeconds(s)}s)`}`);
    console.log(`  ${"".padEnd(12)} ${s.description}`);
    console.log(`  ${"".padEnd(12)} Shows: ${s.shows}\n`);
  }
  console.log("Run one: bun run scenario <id>    Restore: bun run scenario reset");
} else if (arg === "reset") {
  await runner.stop();
  console.log("Network restored: no toxics, link up, server delay 0.");
} else {
  const scenario = scenarioById(arg);
  if (!scenario) {
    console.error(`No scenario "${arg}". Try: bun run scenario list`);
    process.exit(1);
  }
  process.on("SIGINT", async () => {
    console.log("\nStopping…");
    await runner.stop();
    process.exit(130);
  });
  console.log(`${scenario.title}: ${scenario.description}\nWatch for: ${scenario.shows}\n`);
  await runner.run(scenario);
  if (runner.getState().error) process.exit(1);
  console.log(scenario.hold ? "\nConditions stay in place. Restore with: bun run scenario reset" : "\nDone.");
}
