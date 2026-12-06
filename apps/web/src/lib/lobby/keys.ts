import { trackedFetch } from "@/lib/network/tracked-fetch";

// Asking the server for a section's key (POST /api/keys): to open it now
// ("open", recorded as reached) or ahead of time ("prefetch", step 8).

export type KeyReply =
  | { ok: true; sectionId: string; position: number; key: string; version: string; furthestSection: number }
  | { ok: false; code: string; error: string };

const KEY_TIMEOUT_MS = 15_000;

export type KeyReason = "open" | "prefetch";

export async function requestKey(attemptId: string, position: number, reason: KeyReason = "open"): Promise<KeyReply> {
  const result = await trackedFetch("/api/keys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ attemptId, position, reason }),
    cache: "no-store",
    timeoutMs: KEY_TIMEOUT_MS,
  });
  if (!result.response) return { ok: false, code: "NETWORK", error: "No connection." };
  try {
    return (await result.response.json()) as KeyReply;
  } catch {
    return { ok: false, code: "NETWORK", error: "The reply was cut off." };
  }
}
