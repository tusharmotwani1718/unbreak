import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { labEnabled, labRunner, labToxiproxy, serverDelayMs } from "@/lib/lab/lab";
import { scenarioById, scenarioSeconds, SCENARIOS } from "@/lib/lab/scenarios";
import { setServerDelayMs } from "@/lib/lab/server-delay";

// The network lab API (step 10), development and demos only: 404 unless
// NETWORK_LAB=1. For a signed-in admin, or a script holding LAB_TOKEN.
//   GET                                  proxy state, running scenario, server delay, scenario list
//   POST {action:"run", scenario}        play a scenario (in the background)
//   POST {action:"stop"}                 stop it and restore the network
//   POST {action:"serverDelay", ms}      set the slow-server delay directly

const headers = { "Cache-Control": "no-store" };
const fail = (status: number, error: string) => Response.json({ ok: false, error }, { status, headers });

async function allowed(request: Request) {
  const token = process.env.LAB_TOKEN;
  if (token && request.headers.get("authorization") === `Bearer ${token}`) return true;
  const user = await getCurrentUser();
  return user?.role === "admin";
}

async function snapshot() {
  const toxiproxy = labToxiproxy();
  const proxy = await toxiproxy.state().catch((error: Error) => ({ error: error.message }));
  return {
    ok: true,
    proxy,
    run: labRunner().getState(),
    serverDelayMs: serverDelayMs(),
    scenarios: SCENARIOS.map((s) => ({ id: s.id, title: s.title, description: s.description, shows: s.shows, hold: s.hold, seconds: scenarioSeconds(s) })),
  };
}

export async function GET(request: Request) {
  if (!labEnabled()) return fail(404, "Not found.");
  if (!(await allowed(request))) return fail(401, "Admins only.");
  return Response.json(await snapshot(), { headers });
}

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("run"), scenario: z.string() }),
  z.object({ action: z.literal("stop") }),
  z.object({ action: z.literal("serverDelay"), ms: z.number().min(0).max(30_000) }),
]);

export async function POST(request: Request) {
  if (!labEnabled()) return fail(404, "Not found.");
  if (!(await allowed(request))) return fail(401, "Admins only.");
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(400, "Invalid request.");

  try {
    const runner = labRunner();
    if (parsed.data.action === "run") {
      const scenario = scenarioById(parsed.data.scenario);
      if (!scenario) return fail(404, "No such scenario.");
      void runner.run(scenario); // runs in the background; GET shows progress
    } else if (parsed.data.action === "stop") {
      await runner.stop();
    } else {
      setServerDelayMs(parsed.data.ms);
    }
  } catch (error) {
    return fail(502, error instanceof Error ? error.message : "Couldn't reach Toxiproxy.");
  }
  return Response.json(await snapshot(), { headers });
}
