import type { Mode } from "./types";

// How each network mode looks: the student's badge and the examiner's dashboard.
// A plain module (not "use client"), so server components can use it too.

export const MODE_UI: Record<Mode, { label: string; dot: string; text: string }> = {
  normal: { label: "Connection good", dot: "bg-emerald-500", text: "text-muted-foreground" },
  cautious: { label: "Connection unstable", dot: "bg-amber-500", text: "text-amber-700 dark:text-amber-400" },
  constrained: { label: "Slow connection", dot: "bg-orange-500", text: "text-orange-700 dark:text-orange-400" },
  offline: { label: "Offline", dot: "bg-red-500", text: "text-red-700 dark:text-red-400" },
  recovery: { label: "Reconnecting…", dot: "bg-sky-500 animate-pulse", text: "text-sky-700 dark:text-sky-400" },
};

export const modeLabel = (mode: Mode) => MODE_UI[mode].label;
export const modeDot = (mode: Mode) => MODE_UI[mode].dot;
