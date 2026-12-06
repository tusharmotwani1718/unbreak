import { z } from "zod";
import { MAX_SYNC_BATCH, type AttemptStatus, type SyncErrorCode, type SyncResponse } from "@unbreak/shared";
import { getCurrentUser } from "@/lib/auth";
import { dbErrorCode } from "@/lib/db-errors";
import { serverDelayMs } from "@/lib/lab/server-delay";
import { createAdminClient } from "@/lib/supabase/server";

// Answer sync. The device POSTs its pending events in order; the database
// applies the new ones and replies with confirmedUpTo. Resending a batch is
// harmless (see sync_events), so the device simply retries on any failure.
//
// A route handler, not a server action: it's called with plain fetch, so it
// can carry the Idempotency-Key header and keeps working from a page that was
// cached by an older build.

const event = z.discriminatedUnion("type", [
  z.object({
    seq: z.int().positive(),
    type: z.literal("answer"),
    questionId: z.uuid(),
    optionId: z.string().regex(/^[a-z]$/).nullable(),
  }),
  z.object({
    seq: z.int().positive(),
    type: z.literal("open_section"),
    position: z.int().positive(),
    openedAt: z.iso.datetime(),
  }),
  z.object({
    seq: z.int().positive(),
    type: z.literal("submit"),
    hash: z.string().regex(/^[0-9a-f]{64}$/),
  }),
]);

const deviceMode = z.enum(["normal", "cautious", "constrained", "offline", "recovery"]);

/** The device's status report (step 10): informative only, so a bad one is dropped, not refused. */
const status = z
  .object({
    mode: deviceMode.nullable(),
    pending: z.int().min(0).max(100_000),
    modes: z
      .array(z.object({ mode: deviceMode, from: deviceMode.nullable(), reason: z.string().max(200), at: z.iso.datetime() }))
      .max(50),
    made: z.object({ from: z.iso.datetime(), to: z.iso.datetime() }).optional(),
  })
  .optional()
  .catch(undefined);

const body = z.object({
  attemptId: z.uuid(),
  clientId: z.uuid(),
  events: z.array(event).max(MAX_SYNC_BATCH),
  status,
});

/** Decompressed body limit (200 events are ~30 KB): a gzip bomb stops here. */
const MAX_BODY_BYTES = 256 * 1024;


/** The JSON body, gunzipped first when the client compressed it (constrained/recovery batches). */
async function readBody(request: Request): Promise<unknown> {
  try {
    if (request.headers.get("content-encoding") !== "gzip") return await request.json();
    if (!request.body) return null;
    const reader = request.body.pipeThrough(new DecompressionStream("gzip")).getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return JSON.parse(await new Blob(chunks).text());
  } catch {
    return null;
  }
}

const HTTP_STATUS: Record<SyncErrorCode, number> = {
  UNAUTHORIZED: 401,
  BAD_REQUEST: 400,
  ATTEMPT_NOT_FOUND: 404,
  WRONG_DEVICE: 409,
  SEQ_GAP: 409,
  INVALID_EVENT: 422,
  SERVER_ERROR: 500,
};

const DB_CODES: Partial<Record<string, SyncErrorCode>> = {
  ATTEMPT_NOT_FOUND: "ATTEMPT_NOT_FOUND",
  WRONG_DEVICE: "WRONG_DEVICE",
  SEQ_GAP: "SEQ_GAP",
  INVALID_EVENT: "INVALID_EVENT",
  QUESTION_NOT_IN_EXAM: "INVALID_EVENT",
  INVALID_OPTION: "INVALID_EVENT",
};

// Server-Timing tells the browser how long we spent on the request, so the
// client can split a slow reply into "slow server" vs "slow network".
function reply(res: SyncResponse, startedAt: number) {
  const status = res.ok ? 200 : HTTP_STATUS[res.code];
  const dur = (performance.now() - startedAt).toFixed(1);
  return Response.json(res, {
    status,
    headers: { "Cache-Control": "no-store", "Server-Timing": `app;dur=${dur}` },
  });
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const fail = (code: SyncErrorCode, error: string) => reply({ ok: false, code, error }, startedAt);

  const user = await getCurrentUser();
  if (!user || user.role !== "student") return fail("UNAUTHORIZED", "Sign in again to keep syncing.");

  // Testing only: pretend the server is slow (see lib/lab/server-delay.ts).
  const delay = serverDelayMs();
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));

  const parsed = body.safeParse(await readBody(request));
  if (!parsed.success) return fail("BAD_REQUEST", "Malformed sync request.");
  const { attemptId, clientId, events, status: deviceStatus } = parsed.data;

  const { data, error } = await createAdminClient().rpc("sync_events", {
    p_attempt_id: attemptId,
    p_student_id: user.id,
    p_client_id: clientId,
    p_events: events,
    p_status: deviceStatus ?? null,
  });

  if (error) {
    const code = DB_CODES[dbErrorCode(error) ?? ""];
    if (!code) {
      console.error("sync_events failed:", error, "key:", request.headers.get("Idempotency-Key"));
      return fail("SERVER_ERROR", "Sync failed on the server.");
    }
    return fail(code, error.message);
  }

  // sync_events returns jsonb, which the generated types only know as Json.
  const result = data as { confirmedUpTo: number; status: AttemptStatus; serverNow: string };
  return reply({ ok: true, ...result }, startedAt);
}
