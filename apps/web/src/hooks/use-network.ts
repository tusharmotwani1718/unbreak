"use client";

import { useEffect, useSyncExternalStore } from "react";
import { networkMonitor } from "@/lib/network/monitor";
import type { NetworkSnapshot } from "@/lib/network/types";

/** The network monitor's latest snapshot (null until the first ping is in). Runs the monitor while mounted. */
export function useNetwork(): NetworkSnapshot | null {
  useEffect(() => networkMonitor.acquire(), []);
  return useSyncExternalStore(networkMonitor.subscribe, networkMonitor.getSnapshot, () => null);
}
