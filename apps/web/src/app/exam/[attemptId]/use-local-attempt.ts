"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { AttemptView, ExamQuestion, ExamSection } from "@unbreak/shared";
import { openSection } from "@/lib/crypto/section-box";
import { BoxDownloader, type DownloadState } from "@/lib/lobby/downloader";
import { requestKey, type KeyReason, type KeyReply } from "@/lib/lobby/keys";
import { decidePrefetch, paceSec, type PrefetchDecision } from "@/lib/lobby/prefetch";
import { MediaDownloader, type MediaState } from "@/lib/media/media-downloader";
import { decideUpgrade } from "@/lib/media/upgrade-policy";
import { mediaKey } from "@/lib/local/media-store";
import {
  answerTimes,
  countPending,
  openAttempt,
  recordAnswer,
  recordSubmit,
  resetAttempt,
  SealedError,
  setCurrentSection,
  recordOpenSection,
  setFurthestSection,
  setQuestionMarked,
  setQuestionVisited,
} from "@/lib/local/attempt-store";
import { getKeys, putKey } from "@/lib/local/box-store";
import { clientId, type LocalAnswer, type LocalBox, type LocalKey } from "@/lib/local/db";
import { SyncEngine, type ClockAnchor, type SyncState } from "@/lib/local/sync";
import { SYNC } from "@/lib/local/sync-policy";
import type { NetworkSnapshot } from "@/lib/network/types";
import { claimAttempt } from "../actions";

export type { ClockAnchor };

const IDLE_SYNC: SyncState = {
  pending: 0,
  confirmedUpTo: 0,
  connected: false,
  syncing: false,
  problem: null,
  closedStatus: null,
  wrongDevice: false,
  clock: { serverMs: 0, perfMs: 0 },
  plan: { label: "starting", paused: false, batchSize: SYNC.batchSmall, compress: false },
  nextSendAt: null,
  lastBatch: null,
  requests: 0,
};
const IDLE_DOWNLOAD: DownloadState = { total: 0, have: 0, ready: [], current: null, paused: null, error: null, serverNow: null };
const IDLE_MEDIA: MediaState = {
  lowTotal: 0,
  lowHave: 0,
  have: [],
  current: null,
  paused: null,
  error: null,
  upgrade: { sectionId: null, allowed: false, maxBytes: 0, reason: "not started" },
};
const noSubscribe = () => () => {};
const idle = () => IDLE_SYNC;
const idleDownload = () => IDLE_DOWNLOAD;
const idleMedia = () => IDLE_MEDIA;

export type OpenResult = { ok: true } | { ok: false; reason: "offline" | "closed" | "error"; message: string };

/**
 * The exam as this device holds it. Answers are read from and written to
 * IndexedDB; the sync engine sends them to the server in the background, at
 * the pace the network mode calls for. Questions come from encrypted boxes
 * on the device (downloaded in the lobby or in the background), decrypted in
 * memory once the server releases a section's key.
 */
export function useLocalAttempt(view: AttemptView, network: NetworkSnapshot | null) {
  const [loaded, setLoaded] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [engine, setEngine] = useState<SyncEngine | null>(null);
  const [answers, setAnswers] = useState<Record<string, LocalAnswer>>({});
  const [boxes, setBoxes] = useState<Record<string, LocalBox>>({});
  const [keys, setKeys] = useState<Record<string, LocalKey>>({});
  const [opened, setOpened] = useState<Record<string, ExamQuestion[]>>({});
  const [downloader, setDownloader] = useState<BoxDownloader | null>(null);
  const [mediaDownloader, setMediaDownloader] = useState<MediaDownloader | null>(null);
  /** When this attempt's answers were given: the student's pace (step 8). */
  const [answeredAt, setAnsweredAt] = useState<number[]>([]);
  const [lastPrefetch, setLastPrefetch] = useState<{ position: number; at: number; reason: string } | null>(null);
  const [furthest, setFurthest] = useState(view.furthestSection);
  const [current, setCurrent] = useState(view.furthestSection);
  const [sealed, setSealed] = useState(false);
  /** Exam navigation on this device only (see LocalAttempt.visited). */
  const [visited, setVisited] = useState<Set<string>>(() => new Set());
  const [marked, setMarked] = useState<Set<string>>(() => new Set());
  const [savedQuestion, setSavedQuestion] = useState<string | null>(null);
  // Until the local copy is open, count from the page's own serverNow.
  const [pageClock] = useState<ClockAnchor>(() => ({
    serverMs: Date.parse(view.serverNow),
    perfMs: typeof performance === "undefined" ? 0 : performance.now(),
  }));

  useEffect(() => {
    let cancelled = false;
    let started: SyncEngine | null = null;
    let fetching: BoxDownloader | null = null;
    let fetchingMedia: MediaDownloader | null = null;

    (async () => {
      try {
        const opened = await openAttempt(view);
        const pending = await countPending(view.attemptId);
        if (cancelled) return;

        const storedKeys = await getKeys(
          view.sections.map((s) => s.id),
          view.studentId,
        );
        if (cancelled) return;
        fetching = new BoxDownloader(
          view.examId,
          view.studentId,
          view.sections.map(({ id, position, version }) => ({ id, position, version })),
          (box) => setBoxes((prev) => ({ ...prev, [box.sectionId]: box })),
        );
        // A released key says which content version is current.
        for (const k of storedKeys) fetching.setVersion(k.sectionId, k.version);
        const existing = await fetching.start();
        if (cancelled) return;
        setDownloader(fetching);

        // Images: low-res once the boxes are here, high-res as upgrades (step 9).
        fetchingMedia = new MediaDownloader(
          view.examId,
          view.sections.flatMap((s) => s.media.map((m) => ({ ...m, sectionId: s.id, position: s.position }))),
        );
        await fetchingMedia.start();
        if (cancelled) return;
        setMediaDownloader(fetchingMedia);
        setBoxes(Object.fromEntries(existing.map((b) => [b.sectionId, b])));
        setKeys(Object.fromEntries(storedKeys.map((k) => [k.sectionId, k])));

        setAnsweredAt(await answerTimes(view.attemptId));
        setAnswers(Object.fromEntries(opened.answers.map((a) => [a.questionId, a])));
        setFurthest(opened.attempt.furthestSection);
        setCurrent(opened.attempt.currentSection);
        setSealed(opened.attempt.sealed);
        setVisited(new Set(opened.attempt.visited ?? []));
        setMarked(new Set(opened.attempt.marked ?? []));
        setSavedQuestion(opened.attempt.currentQuestion ?? null);
        setFresh(opened.fresh);

        started = new SyncEngine(view.attemptId, clientId(), {
          pending,
          confirmedUpTo: opened.attempt.confirmedUpTo,
          clock: { serverMs: opened.serverNowMs, perfMs: performance.now() },
          deadlineAt: opened.attempt.deadlineAt,
          sealed: opened.attempt.sealed,
        });
        started.start();
        setEngine(started);
        setLoaded(true);
      } catch (error) {
        console.error("Couldn't open the local copy of this attempt:", error);
        if (!cancelled) setLoadError("This browser couldn't store the exam (is private browsing blocking storage?).");
      }
    })();

    return () => {
      cancelled = true;
      started?.stop();
      fetching?.stop();
      fetchingMedia?.stop();
    };
  }, [view]);

  const sync = useSyncExternalStore(engine?.subscribe ?? noSubscribe, engine?.getState ?? idle, idle);

  // The outbox follows the network mode and the server's health.
  const mode = network?.mode ?? null;
  const serverSlow = network?.server?.slow ?? false;
  const modeReason = network?.modeHistory.at(-1)?.reason ?? "";
  const modeReasonRef = useRef(modeReason);
  useEffect(() => {
    modeReasonRef.current = modeReason;
  });
  useEffect(() => {
    engine?.setNetwork(mode, serverSlow, modeReasonRef.current);
  }, [engine, mode, serverSlow]);

  // So does the box download.
  const download = useSyncExternalStore(downloader?.subscribe ?? noSubscribe, downloader?.getState ?? idleDownload, idleDownload);
  useEffect(() => {
    downloader?.setMode(mode);
  }, [downloader, mode]);

  // Decrypt every section whose box and key are both on the device (in memory only).
  useEffect(() => {
    let cancelled = false;
    for (const s of view.sections) {
      const box = boxes[s.id];
      const key = keys[s.id];
      if (!box || !key || opened[s.id]) continue;
      if (box.version !== key.version) {
        // The admin changed this section after the box was downloaded: fetch it again.
        downloader?.setVersion(s.id, key.version);
        void downloader?.need(s.id);
        continue;
      }
      openSection(box, key.key).then(
        (questions) => !cancelled && setOpened((prev) => ({ ...prev, [s.id]: questions })),
        (error) => console.error(`Couldn't decrypt section ${s.position}:`, error),
      );
    }
    return () => {
      cancelled = true;
    };
  }, [view.sections, boxes, keys, opened, downloader]);

  /** Ask the server for a section's key (to open it now, or ahead of time) and keep it on the device. */
  const fetchKey = useCallback(
    async (position: number, reason: KeyReason): Promise<KeyReply> => {
      const reply = await requestKey(view.attemptId, position, reason);
      if (!reply.ok) return reply;
      const key: LocalKey = { sectionId: reply.sectionId, ownerId: view.studentId, key: reply.key, version: reply.version };
      await putKey(key);
      await setFurthestSection(view.attemptId, reply.furthestSection);
      setKeys((prev) => ({ ...prev, [key.sectionId]: key }));
      setFurthest((f) => Math.max(f, reply.furthestSection));
      downloader?.setVersion(key.sectionId, key.version);
      void downloader?.need(key.sectionId); // jumps the queue if the box isn't here yet
      return reply;
    },
    [view.attemptId, view.studentId, downloader],
  );

  // Sections already reached but whose key isn't on this device (a late start,
  // another device, cleared storage): fetch those keys once there's a connection.
  const asking = useRef(new Set<number>());
  useEffect(() => {
    if (!loaded || !downloader || mode === "offline") return;
    for (const s of view.sections) {
      if (s.position > furthest || keys[s.id] || asking.current.has(s.position)) continue;
      asking.current.add(s.position);
      void fetchKey(s.position, "open").then((reply) => {
        if (!reply.ok) asking.current.delete(s.position); // try again on the next change
      });
    }
  }, [loaded, downloader, mode, view.sections, furthest, keys, fetchKey]);

  /** Section list from the page, with questions decrypted on the device for opened ones. */
  const sections: ExamSection[] = useMemo(
    () => view.sections.map((s) => ({ ...s, questions: opened[s.id] })),
    [view.sections, opened],
  );

  const choose = useCallback(
    async (questionId: string, optionId: string | null) => {
      try {
        const answer = await recordAnswer(view.attemptId, questionId, optionId);
        setAnswers((prev) => ({ ...prev, [questionId]: answer }));
        setAnsweredAt((prev) => [...prev, Date.now()]);
        engine?.changed("answer");
      } catch (error) {
        if (error instanceof SealedError) {
          setSealed(true);
          return;
        }
        console.error(error);
        toast.error("Couldn't save that answer on this device.");
      }
    },
    [engine, view.attemptId],
  );

  const submit = useCallback(async () => {
    await recordSubmit(view.attemptId);
    setSealed(true);
    engine?.changed("submit");
  }, [engine, view.attemptId]);

  const showSection = useCallback(
    (position: number) => {
      setCurrent(position);
      void setCurrentSection(view.attemptId, position);
    },
    [view.attemptId],
  );

  /** Move to a section, getting its key first if this device doesn't have it. */
  const goToSection = useCallback(
    async (position: number): Promise<OpenResult> => {
      const section = view.sections.find((s) => s.position === position);
      if (!section) return { ok: false, reason: "error", message: "That section doesn't exist." };
      if (keys[section.id] && position > furthest) {
        // Opening a section whose key was prefetched: no server needed. The
        // outbox tells the server later (it moves furthest_section then).
        try {
          await recordOpenSection(view.attemptId, position);
        } catch (error) {
          if (error instanceof SealedError) return { ok: false, reason: "closed", message: "This attempt is sealed." };
          throw error;
        }
        engine?.changed("answer");
        setFurthest(position);
      } else if (!keys[section.id]) {
        const reply = await fetchKey(position, "open");
        if (!reply.ok) {
          if (reply.code === "NETWORK") {
            return { ok: false, reason: "offline", message: "You're offline. The next section opens once you're back online." };
          }
          if (reply.code === "ATTEMPT_CLOSED") return { ok: false, reason: "closed", message: reply.error };
          return { ok: false, reason: "error", message: reply.error };
        }
      }
      showSection(position);
      return { ok: true };
    },
    [view.sections, view.attemptId, keys, furthest, engine, fetchKey, showSection],
  );

  // ---- Step 8: fetch the next section's key ahead of time when it's worth it ----
  const timeUntilBadSec = network?.timeUntilBadSec ?? null;
  const prefetch: (PrefetchDecision & { position: number | null }) = useMemo(() => {
    const here = view.sections.find((s) => s.position === current);
    const next = view.sections.find((s) => s.position === current + 1);
    const questions = here ? opened[here.id] : undefined;
    const answered = questions ? questions.filter((q) => answers[q.id]?.optionId).length : 0;
    const decision = decidePrefetch({
      mode,
      hasNext: Boolean(next),
      haveNextKey: next ? Boolean(keys[next.id]) : false,
      total: here?.questionCount ?? 0,
      answered,
      paceSec: paceSec(answeredAt),
      timeUntilBadSec,
    });
    return { ...decision, position: next?.position ?? null };
  }, [view.sections, current, opened, answers, keys, mode, answeredAt, timeUntilBadSec]);

  const prefetching = useRef(new Set<number>());
  useEffect(() => {
    if (!loaded || sealed || !prefetch.fetch || prefetch.position === null) return;
    // Only one past the furthest reached: the server would refuse more anyway.
    if (prefetch.position > furthest + 1 || prefetching.current.has(prefetch.position)) return;
    const position = prefetch.position;
    const reason = prefetch.reason;
    prefetching.current.add(position);
    void fetchKey(position, "prefetch").then((reply) => {
      if (reply.ok) setLastPrefetch({ position, at: Date.now(), reason });
      else prefetching.current.delete(position); // try again on the next change
    });
  }, [loaded, sealed, prefetch, furthest, fetchKey]);

  // ---- Step 9: images. Low-res first (the current section's jump the queue), high-res as upgrades ----
  const media = useSyncExternalStore(
    mediaDownloader?.subscribe ?? noSubscribe,
    mediaDownloader?.getState ?? idleMedia,
    idleMedia,
  );
  useEffect(() => {
    mediaDownloader?.setMode(mode);
  }, [mediaDownloader, mode]);
  // Questions before pictures: the general low-res download waits for the section boxes.
  const boxesPending = download.total === 0 || download.have < download.total;
  useEffect(() => {
    mediaDownloader?.setHold(boxesPending);
  }, [mediaDownloader, boxesPending]);

  const currentSection = view.sections.find((s) => s.position === current);
  const currentId = currentSection?.id ?? null;
  useEffect(() => {
    if (currentId) mediaDownloader?.needSection(currentId);
  }, [mediaDownloader, currentId]);

  // Upgrade the section on screen, once it's open and reached (the server only sends high-res for reached sections).
  const upgradeTarget = currentSection && current <= furthest && opened[currentSection.id] ? currentSection.id : null;
  const upgrade = decideUpgrade({
    mode,
    saveData: network?.netInfo?.saveData ?? false,
    serverSlow,
    throughput: network?.throughput ?? null,
  });
  useEffect(() => {
    mediaDownloader?.setUpgrade(upgradeTarget, upgrade.allowed, upgrade.maxBytes, upgrade.reason);
  }, [mediaDownloader, upgradeTarget, upgrade.allowed, upgrade.maxBytes, upgrade.reason]);

  const haveMedia = useMemo(() => new Set(media.have), [media.have]);
  const mediaOnDevice = useCallback(
    (mediaId: string) => ({ low: haveMedia.has(mediaKey(mediaId, "low")), high: haveMedia.has(mediaKey(mediaId, "high")) }),
    [haveMedia],
  );
  const focusMedia = useCallback((mediaId: string) => mediaDownloader?.focus(mediaId), [mediaDownloader]);
  const sectionHd = useMemo(() => {
    const list = currentSection?.media ?? [];
    return { have: list.filter((m) => haveMedia.has(mediaKey(m.id, "high"))).length, total: list.length };
  }, [currentSection, haveMedia]);

  /** A question is on screen: visited, and where a reload comes back to. */
  const visit = useCallback(
    (questionId: string) => {
      setVisited((prev) => (prev.has(questionId) ? prev : new Set(prev).add(questionId)));
      void setQuestionVisited(view.attemptId, questionId);
    },
    [view.attemptId],
  );

  const toggleMark = useCallback(
    (questionId: string) => {
      const next = !marked.has(questionId);
      setMarked((prev) => {
        const copy = new Set(prev);
        if (next) copy.add(questionId);
        else copy.delete(questionId);
        return copy;
      });
      void setQuestionMarked(view.attemptId, questionId, next);
    },
    [view.attemptId, marked],
  );

  /** Move the attempt to this device, then start again from the server's copy. */
  const takeOver = useCallback(async () => {
    const result = await claimAttempt(view.attemptId, clientId());
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    await resetAttempt(view.attemptId);
    window.location.reload();
  }, [view.attemptId]);

  return {
    /**
     * Ready to take answers. A device that just started from the server's copy
     * waits for its first sync too: that's what binds the attempt to it.
     */
    ready: loaded && (!fresh || sync.connected),
    loadError,
    answers,
    sections,
    /** Which sections have their key on this device (opened). */
    keyed: keys,
    download,
    furthest,
    current,
    sealed,
    /** What the timer counts from: the sync engine's latest server-clock reading. */
    clock: engine ? sync.clock : pageClock,
    sync,
    choose,
    submit,
    showSection,
    goToSection,
    prefetch,
    lastPrefetch,
    /** Exam navigation (device only). */
    visited,
    marked,
    savedQuestion,
    visit,
    toggleMark,
    /** Images (step 9). */
    media,
    sectionHd,
    mediaOnDevice,
    focusMedia,
    takeOver,
  };
}
