import { trackedFetch } from "@/lib/network/tracked-fetch";

// Asking the server for a section's key (POST /api/keys). The server records
// the section as reached, so this is "opening" the section.

export type KeyReply =
  | { ok: true; sectionId: string; position: number; key: string; version: string; furthestSection: number }
  | { ok: false; code: string; error: string };

const KEY_TIMEOUT_MS = 15_000;

export async function requestKey(attemptId: string, position: number): Promise<KeyReply> {
  const result = await trackedFetch("/api/keys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ attemptId, position }),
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
