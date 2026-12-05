"use client";

import { CloudOff } from "lucide-react";
import type { Mode, NetworkSnapshot } from "@/lib/network/types";
import { cn } from "@/lib/utils";

const MODE_UI: Record<Mode, { label: string; dot: string; text: string }> = {
  normal: { label: "Connection good", dot: "bg-emerald-500", text: "text-muted-foreground" },
  cautious: { label: "Connection unstable", dot: "bg-amber-500", text: "text-amber-700 dark:text-amber-400" },
  constrained: { label: "Slow connection", dot: "bg-orange-500", text: "text-orange-700 dark:text-orange-400" },
  offline: { label: "Offline", dot: "bg-red-500", text: "text-red-700 dark:text-red-400" },
  recovery: { label: "Reconnecting…", dot: "bg-sky-500 animate-pulse", text: "text-sky-700 dark:text-sky-400" },
};

export const modeLabel = (mode: Mode) => MODE_UI[mode].label;
export const modeDot = (mode: Mode) => MODE_UI[mode].dot;

/** The live connection status in the exam header. */
export function NetworkBadge({ snapshot }: { snapshot: NetworkSnapshot | null }) {
  const ui = snapshot ? MODE_UI[snapshot.mode] : { label: "Checking connection…", dot: "bg-muted-foreground/40", text: "text-muted-foreground" };
  return (
    <span
      className={cn("flex items-center gap-1.5 text-xs", ui.text)}
      role="status"
      aria-live="polite"
      data-mode={snapshot?.mode}
      data-risk={snapshot ? snapshot.probability.toFixed(2) : undefined}
    >
      <span className={cn("size-2 shrink-0 rounded-full", ui.dot)} aria-hidden />
      <span className="hidden sm:inline">{ui.label}</span>
    </span>
  );
}

/** The calm offline banner: the exam keeps working, nothing to do. */
export function OfflineBanner({ snapshot }: { snapshot: NetworkSnapshot | null }) {
  if (snapshot?.mode !== "offline") return null;
  return (
    <div className="border-b bg-muted/60">
      <p className="mx-auto flex max-w-4xl items-center gap-2 px-4 py-2 text-sm text-muted-foreground">
        <CloudOff className="size-4 shrink-0" />
        You&apos;re offline. Keep going: your answers are saved on this device and will be sent when the connection is
        back.
      </p>
    </div>
  );
}
