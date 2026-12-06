// The proof suite (step 10): every network scenario, played on a real Chrome
// through Toxiproxy while a student keeps answering, then checked:
//
//   - every answer on the device reached the server, and the submitted
//     answer sheet's hash matches the device's
//   - no gaps or duplicates (the server confirmed exactly the device's events)
//   - the deadline never moved
//   - the examiner saw the device's mode changes
//   - and what each scenario is meant to show (warning before an outage,
//     batching on a narrow link, "server slow" told apart from the network…)
//
// Writes tests/e2e/out/report.md (and results.json).
//
//   bun run build && bun run e2e            all scenarios
//   bun run e2e outage narrow               just these
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scenarioById } from "../../apps/web/src/lib/lab/scenarios";
import {
  cleanupData,
  db,
  DIRECT_URL,
  LAB_TOKEN,
  makeExam,
  makeUser,
  PASSWORD,
  preflight,
  ROOT,
  startLane,
  STUDENT_URL,
  type Page,
} from "./harness";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const HOLD_SECONDS = 45; // how long "until reset" scenarios are held
const BOT_EVERY_MS = 4_000;
const DELAYED_MS = 10_000;

type Check = { ok: boolean; text: string };
type Sample = { t: number; mode: string | null; policy: string | null };
type Result = {
  id: string;
  title: string;
  seconds: number;
  actions: number;
  events: number;
  modes: string[];
  modeChanges: number;
  offlineSeconds: number;
  warningSeconds: number | null;
  late: { events: number; maxSeconds: number };
  maxBatch: number;
  prefetches: number;
  checks: Check[];
};

// ---- lab API (straight to the app, never through the proxy) -------------------------
async function lab(body?: object) {
  const response = await fetch(`${DIRECT_URL}/api/lab`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${LAB_TOKEN}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`lab API ${response.status}: ${await response.text()}`);
  return response.json() as Promise<{ run: { phase: string; error: string | null } }>;
}

// ---- the student ----------------------------------------------------------------------
const BOT = `(() => {
  const isChecked = (i) => i.getAttribute('aria-checked') === 'true' || i.hasAttribute('data-checked');
  const groups = [...document.querySelectorAll('main section')].filter((g) => g.querySelector('[data-slot=radio-group-item]'));
  const open = groups.find((g) => ![...g.querySelectorAll('[data-slot=radio-group-item]')].some(isChecked));
  const pick = (items) => items[Math.floor(Math.random() * items.length)];
  if (open) { pick([...open.querySelectorAll('[data-slot=radio-group-item]')]).click(); return 'answer'; }
  const next = [...document.querySelectorAll('main button')].find((b) => b.innerText.includes('Next section') && !b.disabled);
  if (next && Math.random() < 0.7) { next.click(); return 'next'; }
  if (groups.length) {
    const items = [...pick(groups).querySelectorAll('[data-slot=radio-group-item]')].filter((i) => !isChecked(i));
    if (items.length) { pick(items).click(); return 'revise'; }
  }
  return 'idle';
})()`;

const idb = (page: Page, body: string) =>
  page.js(`new Promise((res) => { const r = indexedDB.open('unbreak'); r.onsuccess = () => { const d = r.result;
    const get = (store, key) => new Promise((ok) => { const q = d.transaction(store).objectStore(store).get(key); q.onsuccess = () => ok(q.result); });
    const all = (store) => new Promise((ok) => { const q = d.transaction(store).objectStore(store).getAll(); q.onsuccess = () => ok(q.result); });
    (async () => { ${body} })().then((v) => { d.close(); res(v); }, (e) => { d.close(); res({ error: String(e) }); }); }; })`);

async function startAttempt(page: Page, exam: { id: string; title: string }) {
  await page.goto(`${STUDENT_URL}/student`);
  await page.until("the exam card", `document.body.innerText.includes(${JSON.stringify(exam.title)})`);
  for (let i = 0; i < 10 && !(await page.js("location.pathname.startsWith('/exam/')")); i++) {
    await page
      .js(`(() => { const c = [...document.querySelectorAll('[data-testid=exam-card]')].find((c) => c.innerText.includes(${JSON.stringify(exam.title)})); c?.querySelector('button')?.click(); return true; })()`)
      .catch(() => {});
    await sleep(2000);
  }
  const attemptId = (await page.js<string>("location.pathname")).split("/")[2];
  await page.goto(`${STUDENT_URL}/exam/${attemptId}?debug=1`);
  await page.until("section 1", "document.querySelectorAll('main section [data-slot=radio-group-item]').length > 0", 30_000);
  await page.until("normal mode", "document.querySelector('[role=status][data-mode]')?.dataset.mode === 'normal'", 30_000);
  await page.until("a measured baseline", "!document.querySelector('aside').innerText.includes('– / – / –')", 30_000);
  return attemptId;
}

// ---- one scenario -------------------------------------------------------------------------
async function play(id: string, student: Page, admin: Page): Promise<Result> {
  const scenario = scenarioById(id)!;
  const exam = await makeExam(id);
  const attemptId = await startAttempt(student, exam);
  const { data: before } = await db.from("attempts").select("deadline_at").eq("id", attemptId).single();

  const samples: Sample[] = [];
  const checks: Check[] = [];
  const check = (ok: boolean, text: string) => checks.push({ ok, text });
  let actions = 0;
  const t0 = Date.now();
  await lab({ action: "run", scenario: id });

  // Watch, answer, and wait for the scenario to end (or hold it for a while).
  let holdingSince: number | null = null;
  let lastBot = 0;
  let dashboardChecked = false;
  for (;;) {
    await sleep(1000);
    const mode = await student.js<string | null>("document.querySelector('[role=status][data-mode]')?.dataset.mode ?? null").catch(() => null);
    const policy = await student.js<string | null>("(document.querySelector('aside')?.innerText.match(/Policy\\n([^\\n]+)/) || [])[1] ?? null").catch(() => null);
    samples.push({ t: Date.now() - t0, mode, policy });
    if (Date.now() - lastBot >= BOT_EVERY_MS) {
      lastBot = Date.now();
      if ((await student.js<string>(BOT).catch(() => "error")) !== "idle") actions++;
    }

    // The examiner's view, while it happens.
    if (!dashboardChecked && id === "outage" && Date.now() - t0 > 10_000) {
      dashboardChecked = true;
      await admin.goto(`${DIRECT_URL}/admin/exams/${exam.id}/live`);
      await admin.until("the lab panel", "document.querySelector('[data-testid=lab-status]')?.innerText.includes('Running outage')", 15_000)
        .then(() => check(true, "dashboard: the lab panel shows the outage running, link DOWN"), (e) => check(false, `dashboard lab panel: ${e.message}`));
    }
    if (!dashboardChecked && id === "narrow" && holdingSince && Date.now() - holdingSince > 20_000) {
      dashboardChecked = true;
      await admin.goto(`${DIRECT_URL}/admin/exams/${exam.id}/live`);
      await admin.until("the row's mode", `document.querySelector('[data-testid=live-row][data-attempt="${attemptId}"]')?.dataset.mode === 'constrained'`, 30_000)
        .then(() => check(true, "dashboard: the student's row shows 'constrained' (from the device's report)"), (e) => check(false, `dashboard row: ${e.message}`));
    }

    const { run } = await lab();
    if (run.error) throw new Error(`scenario failed: ${run.error}`);
    if (run.phase === "idle") break;
    if (run.phase === "holding") {
      holdingSince ??= Date.now();
      if (Date.now() - holdingSince >= (id === "baseline" ? 25 : HOLD_SECONDS) * 1000) {
        await lab({ action: "stop" });
        break;
      }
    }
  }
  const seconds = Math.round((Date.now() - t0) / 1000);

  // Network restored: let everything arrive, then submit.
  await student.until("normal again", "document.querySelector('[role=status][data-mode]')?.dataset.mode === 'normal'", 60_000);
  await student.until("everything synced", "document.body.innerText.includes('All saved')", 60_000);
  await student.js("[...document.querySelectorAll('header button')].find((b) => b.innerText.trim() === 'Submit').click(); true");
  await student.until("the submit confirmation", "[...document.querySelectorAll('button')].some((b) => b.innerText.includes('Submit exam'))", 10_000);
  await student.js("[...document.querySelectorAll('button')].find((b) => b.innerText.includes('Submit exam')).click(); true");
  await student.until("the submission to reach the server", "document.body.innerText.includes('Everything reached the server')", 60_000);

  // ---- the facts ----
  const device = (await idb(
    student,
    `const attempt = await get('attempts', '${attemptId}');
     const answers = (await all('answers')).filter((a) => a.attemptId === '${attemptId}' && a.optionId);
     return { lastSeq: attempt.lastSeq, answers: Object.fromEntries(answers.map((a) => [a.questionId, a.optionId])) };`,
  )) as { lastSeq: number; answers: Record<string, string> };
  const [{ data: attempt }, { data: answers }, { data: modeLog }, { data: syncLog }, { data: sectionLog }] = await Promise.all([
    db.from("attempts").select("status, confirmed_up_to, hash_matches, deadline_at").eq("id", attemptId).single(),
    db.from("answers").select("question_id, selected_option_id").eq("attempt_id", attemptId).not("selected_option_id", "is", null),
    db.from("mode_log").select("mode, device_at, received_at").eq("attempt_id", attemptId),
    db.from("sync_log").select("events, made_from, at").eq("attempt_id", attemptId),
    db.from("section_log").select("kind").eq("attempt_id", attemptId),
  ]);
  const server = Object.fromEntries((answers ?? []).map((a) => [a.question_id, a.selected_option_id]));

  // Mode sequence seen on the student's screen.
  const seen = samples.map((s) => s.mode).filter((m): m is string => !!m);
  const modes = seen.filter((m, i) => i === 0 || m !== seen[i - 1]);
  const firstOffline = samples.find((s) => s.mode === "offline")?.t ?? null;
  const firstWarning = samples.find((s) => (s.mode === "cautious" || s.mode === "constrained") && (firstOffline === null || s.t < firstOffline))?.t ?? null;
  const late = (syncLog ?? []).filter((s) => s.made_from && Date.parse(s.at) - Date.parse(s.made_from) > DELAYED_MS);
  const result: Result = {
    id,
    title: scenario.title,
    seconds,
    actions,
    events: device.lastSeq,
    modes,
    modeChanges: modes.length - 1,
    offlineSeconds: samples.filter((s) => s.mode === "offline").length,
    warningSeconds: firstOffline !== null && firstWarning !== null ? Math.round((firstOffline - firstWarning) / 1000) : null,
    late: {
      events: late.reduce((n, s) => n + s.events, 0),
      maxSeconds: Math.round(Math.max(0, ...late.map((s) => (Date.parse(s.at) - Date.parse(s.made_from!)) / 1000))),
    },
    maxBatch: Math.max(0, ...(syncLog ?? []).map((s) => s.events)),
    prefetches: (sectionLog ?? []).filter((s) => s.kind === "key_prefetch").length,
    checks,
  };

  // ---- the checks every scenario must pass ----
  const deviceKeys = Object.keys(device.answers).sort();
  check(
    deviceKeys.length > 0 && deviceKeys.length === Object.keys(server).length && deviceKeys.every((q) => server[q] === device.answers[q]),
    `every answer on the device reached the server (${deviceKeys.length} answered, ${device.lastSeq} events)`,
  );
  check(attempt!.status === "submitted" && attempt!.hash_matches === true, "submitted, and the server's answer sheet hash matches the device's");
  check(attempt!.confirmed_up_to === device.lastSeq, `no gaps or duplicates: server confirmed #${attempt!.confirmed_up_to}, device made #${device.lastSeq}`);
  check(attempt!.deadline_at === before!.deadline_at, "the deadline never moved");
  const logged = new Set((modeLog ?? []).map((m) => m.mode));
  const missing = [...new Set(seen)].filter((m) => !logged.has(m));
  check(missing.length === 0, `the examiner got every mode the student's screen showed (${[...logged].join(", ")})${missing.length ? `; missing ${missing.join(", ")}` : ""}`);

  // ---- what this scenario is meant to show ----
  if (id === "baseline") {
    check(modes.length === 1 && modes[0] === "normal", `stayed normal (${modes.join(" → ")})`);
    check(late.length === 0, "every change arrived within 10 s of being made");
  }
  if (id === "tunnel") {
    check(result.warningSeconds !== null && result.warningSeconds > 0, `warned before the outage: cautious/constrained ${result.warningSeconds ?? "–"} s before offline`);
    check(result.offlineSeconds > 0 && result.late.events > 0, `answered while offline: ${result.late.events} changes arrived up to ${result.late.maxSeconds} s after they were made`);
  }
  if (id === "outage") {
    check(result.offlineSeconds > 0 && result.late.events > 0, `answered while offline: ${result.late.events} changes arrived up to ${result.late.maxSeconds} s after they were made`);
    const lateModes = (modeLog ?? []).filter((m) => Date.parse(m.received_at) - Date.parse(m.device_at) > DELAYED_MS);
    check(lateModes.length > 0, `mode changes made offline reached the examiner afterwards (${lateModes.map((m) => m.mode).join(", ")})`);
    await admin.goto(`${DIRECT_URL}/admin/exams/${exam.id}/live?student=${attemptId}`);
    await admin.until("the timeline", "document.querySelectorAll('[data-testid=timeline] [data-delayed]').length > 0", 15_000)
      .then(async () => check(true, `dashboard timeline marks what was made offline (${await admin.js("document.querySelectorAll('[data-testid=timeline] [data-delayed]').length")} amber entries)`),
        (e) => check(false, `dashboard timeline: ${e.message}`));
  }
  if (id === "flaky") {
    check(result.modeChanges <= 12, `the mode didn't flap: ${result.modeChanges} changes in ${seconds} s (${modes.join(" → ")})`);
  }
  if (id === "narrow") {
    check(modes.includes("constrained"), `went constrained (${modes.join(" → ")})`);
    check(result.maxBatch >= 2, `answers were batched: up to ${result.maxBatch} changes per request`);
  }
  if (id === "server-slow") {
    check(samples.some((s) => s.policy?.includes("server slow")), "told apart from the network: the sync policy switched to 'server slow'");
    check(!modes.includes("offline"), `the network itself stayed usable (${modes.join(" → ")})`);
  }
  return result;
}

// ---- report ------------------------------------------------------------------------------
function report(results: Result[], startedAt: Date) {
  const passed = results.every((r) => r.checks.every((c) => c.ok));
  const lines = [
    "# Unbreak: network proof report",
    "",
    `${startedAt.toISOString()} · ${results.length} scenarios · **${passed ? "all checks passed" : "SOME CHECKS FAILED"}**`,
    "",
    "Each scenario ran on a real Chrome through Toxiproxy while a scripted student kept answering (and changing answers), then submitted.",
    "",
    "| Scenario | Length | Student actions | Modes on screen | Offline | Warning before outage | Changes delivered late | Biggest batch | Checks |",
    "|---|---|---|---|---|---|---|---|---|",
    ...results.map(
      (r) =>
        `| ${r.title} | ${r.seconds} s | ${r.actions} (${r.events} events) | ${r.modes.join(" → ")} | ${r.offlineSeconds ? `${r.offlineSeconds} s` : "–"} | ${r.warningSeconds !== null ? `${r.warningSeconds} s` : "–"} | ${r.late.events ? `${r.late.events} (up to ${r.late.maxSeconds} s)` : "–"} | ${r.maxBatch} | ${r.checks.filter((c) => c.ok).length}/${r.checks.length} |`,
    ),
    "",
  ];
  for (const r of results) {
    lines.push(`## ${r.title}`, "", ...r.checks.map((c) => `- ${c.ok ? "✅" : "❌"} ${c.text}`), "");
  }
  const dir = join(ROOT, "tests/e2e/out");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "report.md"), lines.join("\n"));
  writeFileSync(join(dir, "results.json"), JSON.stringify(results, null, 2));
  return { passed, path: join(dir, "report.md") };
}

// ---- main --------------------------------------------------------------------------------
const ALL = ["baseline", "tunnel", "outage", "flaky", "narrow", "server-slow"];
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ALL;
for (const id of wanted) {
  if (!scenarioById(id)) {
    console.error(`Unknown scenario "${id}". Known: ${ALL.join(", ")}`);
    process.exit(1);
  }
}

await preflight();
const startedAt = new Date();
const lane = await startLane();
const results: Result[] = [];
let exitCode = 0;
const shutdown = async () => {
  await lab({ action: "stop" }).catch(() => {});
  await lane.stop();
  const removed = await cleanupData();
  console.log(`Cleaned up: ${removed.exams} test exams, ${removed.users} test users, e2e proxy, server, browser profile.`);
};
process.on("SIGINT", async () => {
  await shutdown();
  process.exit(130);
});

try {
  const studentUser = await makeUser("student", "student");
  const adminUser = await makeUser("admin", "examiner");
  const student = await lane.chrome.newPage();
  const admin = await lane.chrome.newPage();
  await student.login(STUDENT_URL, studentUser.email, PASSWORD, "/student");
  await admin.login(DIRECT_URL, adminUser.email, PASSWORD, "/admin");

  for (const id of wanted) {
    console.log(`\n▶ ${scenarioById(id)!.title}`);
    try {
      const r = await play(id, student, admin);
      results.push(r);
      for (const c of r.checks) console.log(`  ${c.ok ? "PASS" : "FAIL"} ${c.text}`);
    } catch (error) {
      const message = (error as Error).message;
      console.log(`  FAIL ${message}`);
      results.push({
        id, title: scenarioById(id)!.title, seconds: 0, actions: 0, events: 0, modes: [], modeChanges: 0, offlineSeconds: 0,
        warningSeconds: null, late: { events: 0, maxSeconds: 0 }, maxBatch: 0, prefetches: 0, checks: [{ ok: false, text: message }],
      });
      await lab({ action: "stop" }).catch(() => {});
    }
  }
  const { passed, path } = report(results, startedAt);
  console.log(`\n${passed ? "All checks passed." : "Some checks FAILED."} Report: ${path}`);
  if (!passed) exitCode = 1;
} catch (error) {
  console.error(`\nThe suite couldn't run: ${(error as Error).message}`);
  exitCode = 1;
} finally {
  await shutdown();
}
process.exit(exitCode);
