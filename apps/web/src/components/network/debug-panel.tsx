"use client";

import { X } from "lucide-react";
import { useNow } from "@/hooks/use-now";
import type { SyncState } from "@/lib/local/sync";
import type { PrefetchDecision } from "@/lib/lobby/prefetch";
import type { MediaState } from "@/lib/media/media-downloader";

/** What the prefetcher decided for the next section (step 8). */
export type PrefetchInfo = PrefetchDecision & {
  position: number | null;
  last: { position: number; at: number; reason: string } | null;
};

/** Image downloads and the high-res upgrade (step 9). */
export type MediaInfo = { state: MediaState; sectionHd: { have: number; total: number } };
import { PREDICTION, WINDOWS } from "@/lib/network/config";
import type { NetworkSnapshot, SignalName } from "@/lib/network/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { modeDot, modeLabel } from "./network-status";

// The network monitor laid open: what it measures, what it concludes, and why.
// Opened with Shift+D or ?debug=1 on the exam page.

const ms = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${Math.round(v)} ms`);
const bps = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)} Mbps` : `${Math.round(v / 1e3)} kbps`);
const secs = (v: number) => `${Math.round(v / 1000)}s`;

const SIGNAL_LABELS: Record<SignalName, string> = {
  timeUntilBad: "Time until bad",
  jitter: "Jitter ratio",
  failures: "Failures",
  fastVsSlow: "Fast vs normal RTT",
  throughput: "Throughput falling",
  netInfo: "Browser hint",
};

export function DebugPanel({
  snapshot,
  sync,
  prefetch,
  media,
  onClose,
}: {
  snapshot: NetworkSnapshot | null;
  sync?: SyncState;
  prefetch?: PrefetchInfo;
  media?: MediaInfo;
  onClose: () => void;
}) {
  return (
    <aside
      aria-label="Network debug panel"
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-sm flex-col border-l bg-background shadow-xl"
    >
      <div className="flex items-center justify-between border-b px-4 py-2">
        <p className="text-sm font-semibold">Network monitor</p>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close debug panel">
          <X />
        </Button>
      </div>
      {snapshot ? (
        <Body s={snapshot} sync={sync} prefetch={prefetch} media={media} />
      ) : (
        <p className="p-4 text-sm text-muted-foreground">Waiting for the first ping…</p>
      )}
    </aside>
  );
}

function Body({
  s,
  sync,
  prefetch,
  media,
}: {
  s: NetworkSnapshot;
  sync?: SyncState;
  prefetch?: PrefetchInfo;
  media?: MediaInfo;
}) {
  // "Now" = the latest reading, so rendering stays pure (no Date.now()).
  const now = s.history.at(-1)?.at ?? s.modeSince;
  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4 text-xs">
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 text-sm font-medium">
            <span className={cn("size-2.5 rounded-full", modeDot(s.mode))} />
            {s.mode} <span className="font-normal text-muted-foreground">({modeLabel(s.mode)})</span>
          </span>
          <span className="text-muted-foreground">for {secs(now - s.modeSince)}</span>
        </div>
        <Meter label="Degradation risk" value={s.probability} marks={[0.25, 0.5]} />
        <p className="text-muted-foreground">
          Health <strong className="text-foreground">{s.health}</strong> · next ping in{" "}
          <strong className="text-foreground">{s.pingIntervalMs / 1000}s</strong> · browser{" "}
          {s.browserOnline ? "online" : "offline"}
        </p>
      </section>

      {prefetch && <PrefetchSection p={prefetch} />}
      {media && <MediaSection m={media} />}
      {sync && <SyncSection sync={sync} />}

      <section className="flex flex-col gap-1">
        <Heading>RTT, last {WINDOWS.historyMs / 1000}s</Heading>
        <RttChart s={s} now={now} />
        <Legend />
      </section>

      <section>
        <Heading>Measurements</Heading>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <Row k="RTT last / fast / normal" v={`${ms(s.rtt.last)} / ${ms(s.rtt.fast)} / ${ms(s.rtt.slow)}`} />
          <Row k="Fair / bad line" v={`${ms(s.rtt.fairThreshold)} / ${ms(s.rtt.badThreshold)}`} />
          <Row
            k="Jitter fast / normal"
            v={`${ms(s.jitter.fast)} / ${ms(s.jitter.slow)}${s.jitter.ratio !== null ? ` (${s.jitter.ratio.toFixed(1)}×)` : ""}`}
          />
          <Row
            k="Trend"
            v={s.trend ? `${s.trend.slope.toFixed(1)} ms/s, fit ${s.trend.r2.toFixed(2)} (${s.trend.points} pts)` : "–"}
          />
          <Row k="Time until bad" v={s.timeUntilBadSec === null ? "not heading there" : `${s.timeUntilBadSec.toFixed(1)}s`} />
          <Row
            k="Failures"
            v={`${s.failures.recent}/${s.failures.window} recent · ${s.failures.consecutive} in a row · ${s.failures.server} server`}
          />
          <Row
            k="Throughput"
            v={s.throughput ? `${bps(s.throughput.bps)} (${s.throughput.trust}, ${secs(s.throughput.ageMs)} old)` : "not measured yet"}
          />
          <Row
            k="Server time"
            v={
              s.server
                ? `${ms(s.server.lastMs)} (avg ${ms(s.server.smoothedMs)}, normal ${ms(s.server.normalMs)})${s.server.errorsInRow ? ` · ${s.server.errorsInRow} 5xx in a row` : ""}${s.server.slow ? " · SLOW" : ""}`
                : "–"
            }
          />
          <Row
            k="Browser hint"
            v={
              s.netInfo
                ? `${s.netInfo.effectiveType ?? "?"}, ~${s.netInfo.rtt ?? "?"} ms, ${s.netInfo.downlinkMbps ?? "?"} Mbps${s.netInfo.saveData ? ", data saver" : ""}`
                : "not available"
            }
          />
        </dl>
      </section>

      <section className="flex flex-col gap-1.5">
        <Heading>Signals → risk {Math.round(s.probability * 100)}%</Heading>
        {(Object.keys(SIGNAL_LABELS) as SignalName[]).map((name) => (
          <Meter
            key={name}
            label={SIGNAL_LABELS[name]}
            value={s.scores[name] / PREDICTION.weights[name]}
            suffix={`${s.scores[name].toFixed(2)} / ${PREDICTION.weights[name]}`}
          />
        ))}
      </section>

      <section>
        <Heading>Mode history</Heading>
        <ol className="flex flex-col gap-1">
          {[...s.modeHistory].reverse().map((m, i) => (
            <li key={`${m.at}-${i}`} className="flex items-baseline gap-2">
              <span className={cn("size-2 shrink-0 translate-y-px rounded-full", modeDot(m.mode))} />
              <span className="font-medium">{m.mode}</span>
              <span className="flex-1 truncate text-muted-foreground">{m.reason}</span>
              <span className="text-muted-foreground tabular-nums">{secs(now - m.at)} ago</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

/** Whether the next section's key is fetched ahead of time, and why (step 8). */
function PrefetchSection({ p }: { p: PrefetchInfo }) {
  const now = useNow(1000);
  return (
    <section>
      <Heading>Prefetch</Heading>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <Row k="Next section" v={p.position === null ? "none (last section)" : `#${p.position}, ETA ~${Math.round(p.etaSec)}s`} />
        <Row k="Decision" v={`${p.fetch ? "fetch key" : "wait"}: ${p.reason}`} />
        <Row
          k="Last prefetch"
          v={p.last ? `#${p.last.position}, ${secs(Math.max(0, now - p.last.at))} ago (${p.last.reason})` : "–"}
        />
      </dl>
    </section>
  );
}

/** Images on the device, and whether the current section is being upgraded to high-res (step 9). */
function MediaSection({ m }: { m: MediaInfo }) {
  const { state } = m;
  const activity = state.current
    ? `downloading ${state.current.variant} ${state.current.id.slice(0, 8)}`
    : state.paused
      ? `paused (${state.paused})`
      : "idle";
  return (
    <section>
      <Heading>Media</Heading>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <Row k="Low-res" v={`${state.lowHave}/${state.lowTotal} on device`} />
        <Row k="This section HD" v={m.sectionHd.total ? `${m.sectionHd.have}/${m.sectionHd.total}` : "no images"} />
        <Row k="Upgrade" v={`${state.upgrade.allowed ? "on" : "off"}: ${state.upgrade.reason}`} />
        <Row k="Now" v={activity} />
        {state.error && <Row k="Problem" v={state.error} />}
      </dl>
    </section>
  );
}

/** How the outbox is behaving in this mode (step 6). */
function SyncSection({ sync }: { sync: SyncState }) {
  const now = useNow(1000);
  const b = sync.lastBatch;
  const next =
    sync.plan.paused
      ? "paused (offline)"
      : sync.syncing
        ? "sending now"
        : sync.nextSendAt === null
          ? "nothing to send"
          : `in ${Math.max(0, Math.ceil((sync.nextSendAt - now) / 1000))}s`;
  return (
    <section>
      <Heading>Sync</Heading>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <Row k="Policy" v={sync.plan.label} />
        <Row k="Queue" v={`${sync.pending} pending · batches up to ${sync.plan.batchSize} · gzip ${sync.plan.compress ? "on" : "off"}`} />
        <Row k="Next send" v={next} />
        <Row k="Requests" v={`${sync.requests} sent · confirmed up to #${sync.confirmedUpTo}`} />
        <Row
          k="Last batch"
          v={
            b
              ? `${b.events} events, ${b.bytes} B${b.sentBytes < b.bytes ? ` → ${b.sentBytes} B gzip (−${Math.round((1 - b.sentBytes / b.bytes) * 100)}%)` : ""}, ${ms(b.ms)}, ${secs(now - b.at)} ago`
              : "–"
          }
        />
        {sync.problem && <Row k="Problem" v={sync.problem} />}
      </dl>
    </section>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-1 font-semibold uppercase tracking-wide text-muted-foreground">{children}</h3>;
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="tabular-nums">{v}</dd>
    </>
  );
}

function Meter({ label, value, marks = [], suffix }: { label: string; value: number; marks?: number[]; suffix?: string }) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex justify-between">
        <span>{label}</span>
        <span className="text-muted-foreground tabular-nums">{suffix ?? `${pct}%`}</span>
      </div>
      <div className="relative h-1.5 rounded-full bg-muted">
        <div
          className={cn("h-full rounded-full", pct >= 50 ? "bg-orange-500" : pct >= 25 ? "bg-amber-500" : "bg-emerald-500")}
          style={{ width: `${pct}%` }}
        />
        {marks.map((m) => (
          <span key={m} className="absolute inset-y-0 w-px bg-foreground/30" style={{ left: `${m * 100}%` }} />
        ))}
      </div>
    </div>
  );
}

// ---- RTT chart ---------------------------------------------------------------

const W = 340;
const H = 150;
const PAD = { l: 34, r: 6, t: 8, b: 16 };

function RttChart({ s, now }: { s: NetworkSnapshot; now: number }) {
  const span = WINDOWS.historyMs;
  const ok = s.history.filter((h) => h.ok && h.rtt !== null);
  const top = Math.max(s.rtt.badThreshold * 1.15, ...ok.map((h) => h.rtt!), 50);
  const x = (at: number) => PAD.l + ((at - (now - span)) / span) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - Math.min(v, top) / top) * (H - PAD.t - PAD.b);
  const line = (key: "fast" | "slow") =>
    s.history
      .filter((h) => h[key] !== null)
      .map((h) => `${x(h.at).toFixed(1)},${y(h[key]!).toFixed(1)}`)
      .join(" ");

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Ping round-trip times">
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={PAD.l} x2={W - PAD.r} y1={y(top * f)} y2={y(top * f)} className="stroke-border" strokeWidth={1} />
          <text x={PAD.l - 4} y={y(top * f) + 3} textAnchor="end" className="fill-muted-foreground" fontSize={9}>
            {Math.round(top * f)}
          </text>
        </g>
      ))}
      <text x={W - PAD.r} y={H - 3} textAnchor="end" className="fill-muted-foreground" fontSize={9}>
        now
      </text>
      <text x={PAD.l} y={H - 3} className="fill-muted-foreground" fontSize={9}>
        −{span / 1000}s
      </text>

      <line
        x1={PAD.l}
        x2={W - PAD.r}
        y1={y(s.rtt.badThreshold)}
        y2={y(s.rtt.badThreshold)}
        className="stroke-red-500"
        strokeDasharray="4 3"
        strokeWidth={1}
      />
      <line
        x1={PAD.l}
        x2={W - PAD.r}
        y1={y(s.rtt.fairThreshold)}
        y2={y(s.rtt.fairThreshold)}
        className="stroke-amber-500"
        strokeDasharray="1 3"
        strokeWidth={1}
      />

      <polyline points={line("slow")} fill="none" className="stroke-muted-foreground" strokeDasharray="3 2" strokeWidth={1.25} />
      <polyline points={line("fast")} fill="none" className="stroke-sky-500" strokeWidth={1.5} />

      {s.history.map((h, i) =>
        h.ok && h.rtt !== null ? (
          <circle
            key={i}
            cx={x(h.at)}
            cy={y(h.rtt)}
            r={2.5}
            strokeWidth={1.25}
            className={
              h.setup
                ? "fill-background stroke-muted-foreground"
                : h.downloading
                  ? "fill-orange-500 stroke-orange-500"
                  : "fill-foreground stroke-foreground"
            }
          />
        ) : (
          <text key={i} x={x(h.at)} y={PAD.t + 6} textAnchor="middle" fontSize={10} className="fill-red-500">
            ×
          </text>
        ),
      )}
    </svg>
  );
}

function Legend() {
  const item = (swatch: React.ReactNode, text: string) => (
    <span className="flex items-center gap-1">
      {swatch}
      {text}
    </span>
  );
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
      {item(<span className="size-2 rounded-full bg-foreground" />, "ping")}
      {item(<span className="size-2 rounded-full border border-muted-foreground" />, "incl. setup (ignored)")}
      {item(<span className="size-2 rounded-full bg-orange-500" />, "during download (ignored)")}
      {item(<span className="text-red-500">×</span>, "failed")}
      {item(<span className="h-0.5 w-3 bg-sky-500" />, "fast avg")}
      {item(<span className="h-0.5 w-3 border-t border-dashed border-muted-foreground" />, "normal")}
      {item(<span className="h-0.5 w-3 border-t border-dashed border-red-500" />, "bad line")}
      {item(<span className="h-0.5 w-3 border-t border-dotted border-amber-500" />, "fair line")}
    </div>
  );
}
