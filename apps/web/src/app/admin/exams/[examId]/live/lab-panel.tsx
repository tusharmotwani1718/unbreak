"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, FlaskConical, Loader2, Play, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { RunState } from "@/lib/lab/runner";
import type { ProxyState } from "@/lib/lab/toxiproxy";
import { cn } from "@/lib/utils";

// The network lab (step 10, NETWORK_LAB=1 only): play a scenario on the
// Toxiproxy proxy in front of the app and watch the students react.

type LabSnapshot = {
  ok: true;
  proxy: ProxyState | { error: string };
  run: RunState;
  serverDelayMs: number;
  scenarios: { id: string; title: string; description: string; shows: string; hold: boolean; seconds: number }[];
};

export function LabPanel() {
  const [lab, setLab] = useState<LabSnapshot | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [throughProxy, setThroughProxy] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch("/api/lab", { cache: "no-store" }).catch(() => null);
    if (response?.ok) setLab(await response.json());
  }, []);

  useEffect(() => {
    // The lab's own requests shouldn't go through the toxics it adds.
    const t = setTimeout(() => {
      setThroughProxy(window.location.port === "8080");
      void load();
    }, 0);
    const id = setInterval(() => document.visibilityState === "visible" && void load(), 2_000);
    return () => {
      clearTimeout(t);
      clearInterval(id);
    };
  }, [load]);

  async function post(body: object, label: string) {
    setBusy(label);
    try {
      const response = await fetch("/api/lab", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const reply = await response.json().catch(() => null);
      if (!response.ok) toast.error(reply?.error ?? "The lab didn't respond.");
      else setLab(reply);
    } finally {
      setBusy(null);
    }
  }

  const run = lab?.run;
  const proxy = lab && !("error" in lab.proxy) ? lab.proxy : null;
  const elapsed = run?.startedAt && run.phase !== "idle" ? Math.round(((run.log.at(-1)?.at ?? run.startedAt) - run.startedAt) / 1000) : null;

  return (
    <Card data-testid="lab-panel">
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2">
            <FlaskConical className="size-4" /> Network lab
          </CardTitle>
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => post({ action: "stop" }, "stop")}
          >
            {busy === "stop" ? <Loader2 className="animate-spin" /> : <RotateCcw />} Stop &amp; restore network
          </Button>
        </div>
        <CardDescription>
          Development only (NETWORK_LAB=1). Changes the Toxiproxy proxy between students and the app; students on :8080 feel it.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {throughProxy && (
          <p className="flex items-center gap-2 rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-400">
            <AlertTriangle className="size-4 shrink-0" />
            You&apos;re viewing this through Toxiproxy (:8080), so the dashboard suffers its own toxics. Open it on :3000 instead.
          </p>
        )}
        {lab && "error" in lab.proxy && (
          <p className="text-xs text-destructive">Toxiproxy unreachable: {lab.proxy.error} (is `bun run docker:up` running?)</p>
        )}

        <div className="grid gap-2 sm:grid-cols-3">
          {lab?.scenarios.map((s) => {
            const current = run?.scenario === s.id && run.phase !== "idle";
            return (
              <button
                key={s.id}
                type="button"
                disabled={busy !== null}
                onClick={() => post({ action: "run", scenario: s.id }, s.id)}
                className={cn(
                  "flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors hover:bg-muted/50 disabled:opacity-60",
                  current && "border-primary bg-primary/5",
                )}
                title={s.shows}
              >
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  {busy === s.id ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
                  {s.title}
                  <span className="ml-auto text-xs font-normal text-muted-foreground">{s.hold ? "until reset" : `~${s.seconds}s`}</span>
                </span>
                <span className="text-xs text-muted-foreground">{s.description}</span>
              </button>
            );
          })}
        </div>

        <div className="grid gap-3 text-xs sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <p className="font-medium">Now</p>
            <p className="text-muted-foreground" data-testid="lab-status">
              {run?.phase === "running"
                ? `Running ${run.scenario}${elapsed !== null ? ` (${elapsed}s in)` : ""}`
                : run?.phase === "holding"
                  ? `Holding ${run.scenario} conditions`
                  : "No scenario running"}
              {" · "}
              link {proxy ? (proxy.enabled ? "up" : "DOWN") : "?"}
              {proxy?.toxics.length
                ? ` · ${proxy.toxics.map((t) => `${t.name} ${Object.entries(t.attributes).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(" ")}`).join(", ")}`
                : " · no toxics"}
              {lab?.serverDelayMs ? ` · server delay ${lab.serverDelayMs} ms` : ""}
            </p>
            {run?.error && <p className="text-destructive">{run.error}</p>}
          </div>
          <div className="flex flex-col gap-1">
            <p className="font-medium">Log</p>
            <ol className="max-h-28 overflow-y-auto font-mono text-muted-foreground">
              {[...(run?.log ?? [])].reverse().map((entry, i) => (
                <li key={`${entry.at}-${i}`}>
                  {new Date(entry.at).toLocaleTimeString(undefined, { hour12: false })} {entry.note}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
