"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { CheckCircle2, CloudOff, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";
import type { ExamSection } from "@unbreak/shared";
import { NetworkBadge } from "@/components/network/network-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useNetwork } from "@/hooks/use-network";
import { formatClock, formatDateTime, formatDuration } from "@/lib/format";
import { BoxDownloader, type DownloadState } from "@/lib/lobby/downloader";
import { MediaDownloader, type MediaState } from "@/lib/media/media-downloader";
import { cn } from "@/lib/utils";
import { startAttempt } from "@/app/student/actions";

const IDLE: DownloadState = { total: 0, have: 0, ready: [], current: null, paused: null, error: null, serverNow: null };
const IDLE_MEDIA: MediaState = {
  lowTotal: 0,
  lowHave: 0,
  have: [],
  current: null,
  paused: null,
  error: null,
  upgrade: { sectionId: null, allowed: false, maxBytes: 0, reason: "lobby: low-res only" },
};
const noSubscribe = () => () => {};
const idle = () => IDLE;
const idleMedia = () => IDLE_MEDIA;

/** Spread the start over a few seconds, so a whole class doesn't hit the server in the same instant. */
const START_SPREAD_MS = 3_000;

type Props = {
  exam: { id: string; title: string; durationSeconds: number };
  window: { lobbyOpensAt: string; startsAt: string; endsAt: string };
  sections: ExamSection[];
  studentId: string;
  serverNow: string;
};

/** The server clock, estimated from a reading plus the monotonic clock, refreshed every 250 ms. */
function useServerNow(readingIso: string) {
  const [now, setNow] = useState(() => Date.parse(readingIso));
  useEffect(() => {
    const serverMs = Date.parse(readingIso);
    const perfMs = performance.now();
    const id = setInterval(() => setNow(serverMs + performance.now() - perfMs), 250);
    return () => clearInterval(id);
  }, [readingIso]);
  return now;
}

export function LobbyClient({ exam, window, sections, studentId, serverNow }: Props) {
  const network = useNetwork();
  const [downloader, setDownloader] = useState<BoxDownloader | null>(null);
  const download = useSyncExternalStore(downloader?.subscribe ?? noSubscribe, downloader?.getState ?? idle, idle);

  // Download every section's box (encrypted) in the background.
  useEffect(() => {
    const d = new BoxDownloader(
      exam.id,
      studentId,
      sections.map(({ id, position, version }) => ({ id, position, version })),
    );
    void d.start().then(() => setDownloader(d));
    return () => d.stop();
  }, [exam.id, studentId, sections]);

  // Then every image in low-res (step 9; high-res only comes during the exam).
  const [mediaDownloader, setMediaDownloader] = useState<MediaDownloader | null>(null);
  const media = useSyncExternalStore(mediaDownloader?.subscribe ?? noSubscribe, mediaDownloader?.getState ?? idleMedia, idleMedia);
  useEffect(() => {
    const d = new MediaDownloader(
      exam.id,
      sections.flatMap((s) => s.media.map((m) => ({ ...m, sectionId: s.id, position: s.position }))),
    );
    void d.start().then(() => setMediaDownloader(d));
    return () => d.stop();
  }, [exam.id, sections]);

  const mode = network?.mode ?? null;
  useEffect(() => {
    downloader?.setMode(mode);
    mediaDownloader?.setMode(mode);
  }, [downloader, mediaDownloader, mode]);
  // Questions before pictures.
  const boxesPending = download.total === 0 || download.have < download.total;
  useEffect(() => {
    mediaDownloader?.setHold(boxesPending);
  }, [mediaDownloader, boxesPending]);

  // Re-anchor the countdown on each box reply's server clock (this page may be an old cached copy).
  const now = useServerNow(download.serverNow ?? serverNow);
  const opensAt = Date.parse(window.lobbyOpensAt);
  const startsAt = Date.parse(window.startsAt);
  const endsAt = Date.parse(window.endsAt);
  const phase = now < opensAt ? "before" : now < startsAt ? "lobby" : now < endsAt ? "started" : "ended";

  // Once started, enable Start after a random spread (decided once per page).
  const [spread] = useState(() => Math.random() * START_SPREAD_MS);
  const canStart = phase === "started" && now >= startsAt + spread;

  const [starting, startTransition] = useTransition();
  const start = () =>
    startTransition(async () => {
      // On success the action redirects to the exam page.
      const result = await startAttempt(exam.id);
      if (result && !result.ok) toast.error(result.error);
    });

  const imageTotal = sections.reduce((n, s) => n + s.media.length, 0);
  const allHere = download.total > 0 && download.have === download.total && media.lowHave === imageTotal;

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 p-4 sm:p-6">
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <CardTitle>{exam.title}</CardTitle>
            <NetworkBadge snapshot={network} />
          </div>
          <CardDescription>
            Starts {formatDateTime(window.startsAt)} · {formatDuration(exam.durationSeconds)} · ends{" "}
            {formatDateTime(window.endsAt)}
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-5">
          <div className="text-center">
            <p className="text-sm text-muted-foreground">
              {phase === "before" ? "Lobby opens in" : phase === "lobby" ? "Exam starts in" : phase === "started" ? "The exam has started" : "This exam has ended"}
            </p>
            {(phase === "before" || phase === "lobby") && (
              <p className="font-mono text-4xl tabular-nums" role="timer">
                {formatClock((phase === "before" ? opensAt : startsAt) - now)}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">Exam on this device</span>
              <span className="text-muted-foreground tabular-nums" data-testid="lobby-progress">
                {download.have}/{download.total || sections.length} sections
              </span>
            </div>
            <Progress value={download.total ? (download.have / download.total) * 100 : 0} />
            {imageTotal > 0 && (
              <>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">Images (preview quality)</span>
                  <span className="text-muted-foreground tabular-nums" data-testid="lobby-media-progress">
                    {media.lowHave}/{imageTotal} images
                  </span>
                </div>
                <Progress value={(media.lowHave / imageTotal) * 100} />
              </>
            )}
            <p className="text-xs text-muted-foreground">
              {download.paused === "offline" ? (
                <span className="flex items-center gap-1">
                  <CloudOff className="size-3.5" /> Offline: the download continues when you&apos;re back.
                </span>
              ) : download.paused === "not-open" ? (
                "The download starts when the lobby opens."
              ) : allHere ? (
                "Everything is here. If your connection drops during the exam, you can keep going."
              ) : (
                "Downloading in the background. Each section stays locked until you reach it in the exam."
              )}
            </p>
          </div>

          <ul className="flex flex-col gap-1.5 text-sm">
            {sections.map((s) => {
              const downloading = download.current === s.id;
              return (
                <li key={s.id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
                  <span className="flex items-center gap-2">
                    <Lock className="size-3.5 text-muted-foreground" aria-label="Locked" />
                    {s.position}. {s.title}
                    <span className="text-xs text-muted-foreground">({s.questionCount} questions)</span>
                  </span>
                  <SectionStatus downloading={downloading} done={download.ready.includes(s.id)} />
                </li>
              );
            })}
          </ul>
        </CardContent>

        <CardFooter className="flex flex-col items-stretch gap-2">
          <Button onClick={start} disabled={!canStart || starting} size="lg">
            {starting ? "Opening…" : phase === "started" && !canStart ? "Opening in a moment…" : "Start exam"}
          </Button>
          {phase === "started" && !allHere && (
            <p className="text-center text-xs text-muted-foreground">
              Not everything is downloaded yet; the rest continues in the background during the exam.
            </p>
          )}
        </CardFooter>
      </Card>
    </main>
  );
}

function SectionStatus({ downloading, done }: { downloading: boolean; done: boolean }) {
  return (
    <span className={cn("flex items-center gap-1 text-xs", done ? "text-primary" : "text-muted-foreground")}>
      {downloading ? <Loader2 className="size-3.5 animate-spin" /> : done ? <CheckCircle2 className="size-3.5" /> : null}
      {downloading ? "downloading" : done ? "on device, encrypted" : "waiting"}
    </span>
  );
}
