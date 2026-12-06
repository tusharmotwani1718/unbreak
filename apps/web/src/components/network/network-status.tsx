"use client";

import { CloudOff } from "lucide-react";
import { MODE_UI } from "@/lib/network/mode-ui";
import type { NetworkSnapshot } from "@/lib/network/types";
import { cn } from "@/lib/utils";

export { modeDot, modeLabel } from "@/lib/network/mode-ui";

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
