// Test harness for the e2e proof suite (step 10): a test lane of its own, a
// headless Chrome driven over the DevTools protocol, and throwaway data.
//
//   browser (student) ──► :8081 Toxiproxy "e2e" ──► :3001 next start (NETWORK_LAB=1)
//   browser (admin)   ──────────────────────────────► :3001   (never slowed)
//
// Nothing here touches the dev setup (:8080 "web" → :3000).
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@unbreak/shared";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

export const ROOT = join(import.meta.dir, "../..");
export const WEB = join(ROOT, "apps/web");
const PROFILE = join(WEB, ".next/e2e-profile");

export const TOXIPROXY_URL = process.env.TOXIPROXY_URL || "http://localhost:8474";
export const PROXY = "e2e";
export const STUDENT_URL = "http://localhost:8081"; // through Toxiproxy
export const DIRECT_URL = "http://localhost:3001"; // straight to the app
const CDP_PORT = 9333;
export const LAB_TOKEN = crypto.randomUUID();

export const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
  auth: { persistSession: false },
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- environment ---------------------------------------------------------------
export async function preflight() {
  const problems: string[] = [];
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) problems.push("SUPABASE_URL / SUPABASE_SECRET_KEY missing (apps/web/.env.local)");
  if (!existsSync(join(WEB, ".next/BUILD_ID"))) problems.push("no production build: run `bun run build` first");
  if (!(await fetch(`${TOXIPROXY_URL}/version`).then((r) => r.ok, () => false))) problems.push(`Toxiproxy not reachable at ${TOXIPROXY_URL}: run \`bun run docker:up\``);
  for (const port of [3001, 8081, CDP_PORT]) {
    if (await fetch(`http://127.0.0.1:${port}`).then(() => true, () => false)) problems.push(`port ${port} is in use`);
  }
  if (problems.length) {
    console.error(`Can't run the e2e suite:\n  - ${problems.join("\n  - ")}`);
    process.exit(1);
  }
}

export type Lane = { stop: () => Promise<void> };

/** Proxy + app server + Chrome. */
export async function startLane(): Promise<Lane & { chrome: Chrome }> {
  await fetch(`${TOXIPROXY_URL}/proxies`, {
    method: "POST",
    body: JSON.stringify({ name: PROXY, listen: "127.0.0.1:8081", upstream: "127.0.0.1:3001", enabled: true }),
  });
  const server = Bun.spawn(["bunx", "next", "start", "-p", "3001"], {
    cwd: WEB,
    env: { ...process.env, NETWORK_LAB: "1", TOXIPROXY_PROXY: PROXY, TOXIPROXY_URL, LAB_TOKEN, SYNC_DEBUG_DELAY_MS: "0" },
    stdout: "ignore",
    stderr: "ignore",
  });
  const chromeProc = Bun.spawn(
    [process.env.CHROME_BIN || "google-chrome", "--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${PROFILE}`,
      "--no-first-run", "--no-default-browser-check", "--window-size=1280,900", "about:blank"],
    { stdout: "ignore", stderr: "ignore" },
  );
  const stop = async () => {
    await fetch(`${TOXIPROXY_URL}/proxies/${PROXY}`, { method: "DELETE" }).catch(() => {});
    chromeProc.kill();
    server.kill();
    await sleep(500);
    rmSync(PROFILE, { recursive: true, force: true });
  };
  try {
    for (let i = 0; i < 120 && !(await fetch(`${DIRECT_URL}/login`).then((r) => r.ok, () => false)); i++) await sleep(500);
    const devtools = async () =>
      (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`).then((r) => r.json(), () => null)) as { webSocketDebuggerUrl: string } | null;
    let version = await devtools();
    for (let i = 0; i < 40 && !version; i++) {
      await sleep(250);
      version = await devtools();
    }
    if (!version) throw new Error("Chrome didn't start");
    return { stop, chrome: await Chrome.connect(version.webSocketDebuggerUrl) };
  } catch (error) {
    await stop();
    throw error;
  }
}

// ---- Chrome over the DevTools protocol ---------------------------------------------
type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

export class Chrome {
  private nextId = 0;
  private pending = new Map<number, Pending>();
  private constructor(private ws: WebSocket) {
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data as string);
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message));
      else p.resolve(m.result);
    };
  }

  static async connect(url: string) {
    const ws = new WebSocket(url);
    await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
    return new Chrome(ws);
  }

  send(method: string, params: object = {}, sessionId?: string): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`no reply to ${method} in 30 s`));
      }, 30_000);
    });
  }

  /** A tab in its own browser context (its own cookies and storage). */
  async newPage(): Promise<Page> {
    const { browserContextId } = await this.send("Target.createBrowserContext");
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
    return new Page(this, sessionId);
  }
}

export class Page {
  constructor(
    private chrome: Chrome,
    private sessionId: string,
  ) {}

  send(method: string, params: object = {}) {
    return this.chrome.send(method, params, this.sessionId);
  }

  async goto(url: string) {
    await this.send("Page.navigate", { url });
  }

  async reload() {
    await this.send("Page.reload");
  }

  async js<T = any>(expression: string): Promise<T> {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "evaluation failed");
    return r.result.value as T;
  }

  async until(what: string, expression: string, ms = 30_000) {
    const end = Date.now() + ms;
    let last = "";
    while (Date.now() < end) {
      try {
        if (await this.js(expression)) return;
      } catch (e) {
        last = (e as Error).message;
      }
      await sleep(300);
    }
    const text = await this.js<string>("(document.querySelector('aside')?.innerText ?? document.body.innerText).slice(0, 500)").catch(() => "");
    throw new Error(`timed out waiting for ${what}${last ? ` (${last})` : ""} | page: ${text.replace(/\s+/g, " ")}`);
  }

  async login(base: string, email: string, password: string, home: string) {
    await this.goto(`${base}/login`);
    await this.until("the login form", "!!document.querySelector('#email')");
    await this.js(
      `document.querySelector('#email').value=${JSON.stringify(email)}; document.querySelector('[name=password]').value=${JSON.stringify(password)}; document.querySelector('button[type=submit]').click(); true`,
    );
    await this.until(`${home} after login`, `location.pathname === ${JSON.stringify(home)}`);
  }
}

// ---- throwaway data ----------------------------------------------------------------
const tag = Date.now().toString(36);
const created = { users: [] as string[], exams: [] as string[] };
export const PASSWORD = `pw-${crypto.randomUUID()}`;

export async function makeUser(kind: "admin" | "student", label: string) {
  const email = `e2e-${kind}-${label}-${tag}@unbreak.dev`;
  const { data, error } = await db.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: `E2E ${label}` },
  });
  if (error) throw error;
  created.users.push(data.user.id);
  await db.from("profiles").update({ role: kind, full_name: `E2E ${label}` }).eq("id", data.user.id);
  return { id: data.user.id, email };
}

/** A published exam that has already started: 3 sections of 4 two-option questions. */
export async function makeExam(label: string) {
  const title = `E2E ${label} ${tag}`;
  const { data: exam, error } = await db
    .from("exams")
    .insert({ title, duration_seconds: 1800, published: true, starts_at: new Date(Date.now() - 30_000).toISOString() })
    .select("id")
    .single();
  if (error) throw error;
  created.exams.push(exam.id);
  for (let p = 1; p <= 3; p++) {
    const { data: s } = await db.from("sections").insert({ exam_id: exam.id, title: `Part ${p}`, position: p }).select("id").single();
    await db.from("questions").insert(
      [1, 2, 3, 4].map((q) => ({
        section_id: s!.id,
        position: q,
        prompt: `${label} S${p}Q${q}`,
        options: [
          { id: "a", text: "first" },
          { id: "b", text: "second" },
          { id: "c", text: "third" },
        ],
      })),
    );
  }
  return { id: exam.id, title };
}

export async function cleanupData() {
  for (const id of created.exams) await db.from("exams").delete().eq("id", id);
  for (const id of created.users) await db.auth.admin.deleteUser(id);
  return { exams: created.exams.length, users: created.users.length };
}
