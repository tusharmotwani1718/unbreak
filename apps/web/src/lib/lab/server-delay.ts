import "server-only";

// Testing only: make the sync route slow on purpose (fast network, slow
// server), which Toxiproxy can't do: it slows the pings too. Starts from
// SYNC_DEBUG_DELAY_MS; the network lab (NETWORK_LAB=1) can change it while
// the server runs. Kept on globalThis so every route sees the same value.

const store = globalThis as typeof globalThis & { __unbreakServerDelayMs?: number };

export function serverDelayMs(): number {
  return store.__unbreakServerDelayMs ?? (Number(process.env.SYNC_DEBUG_DELAY_MS) || 0);
}

export function setServerDelayMs(ms: number) {
  store.__unbreakServerDelayMs = Math.max(0, Math.min(30_000, Math.round(ms)));
}
