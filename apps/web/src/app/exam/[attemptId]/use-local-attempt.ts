"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { AttemptView, ExamSection } from "@unbreak/shared";
import {
  countPending,
  openAttempt,
  recordAnswer,
  recordSubmit,
  resetAttempt,
  saveSections,
  SealedError,
  setCurrentSection,
} from "@/lib/local/attempt-store";
import { clientId, type LocalAnswer, type LocalSection } from "@/lib/local/db";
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
const noSubscribe = () => () => {};
const idle = () => IDLE_SYNC;

/**
 * The exam as this device holds it. Answers are read from and written to
 * IndexedDB; the sync engine sends them to the server in the background, at
 * the pace the network mode calls for.
 */
export function useLocalAttempt(view: AttemptView, network: NetworkSnapshot | null) {
  const [loaded, setLoaded] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [engine, setEngine] = useState<SyncEngine | null>(null);
  const [answers, setAnswers] = useState<Record<string, LocalAnswer>>({});
  const [localSections, setLocalSections] = useState<LocalSection[]>([]);
  const [furthest, setFurthest] = useState(view.furthestSection);
  const [current, setCurrent] = useState(view.furthestSection);
  const [sealed, setSealed] = useState(false);
  // Until the local copy is open, count from the page's own serverNow.
  const [pageClock] = useState<ClockAnchor>(() => ({
    serverMs: Date.parse(view.serverNow),
    perfMs: typeof performance === "undefined" ? 0 : performance.now(),
  }));

  useEffect(() => {
    let cancelled = false;
    let started: SyncEngine | null = null;

    (async () => {
      try {
        const opened = await openAttempt(view);
        const pending = await countPending(view.attemptId);
        if (cancelled) return;

        setAnswers(Object.fromEntries(opened.answers.map((a) => [a.questionId, a])));
        setLocalSections(opened.sections);
        setFurthest(opened.attempt.furthestSection);
        setCurrent(opened.attempt.currentSection);
        setSealed(opened.attempt.sealed);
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
    };
  }, [view]);

  const sync = useSyncExternalStore(engine?.subscribe ?? noSubscribe, engine?.getState ?? idle, idle);

  // The outbox follows the network mode and the server's health.
  const mode = network?.mode ?? null;
  const serverSlow = network?.server?.slow ?? false;
  useEffect(() => {
    engine?.setNetwork(mode, serverSlow);
  }, [engine, mode, serverSlow]);

  /** Section list from the page, with questions from the device for unlocked ones. */
  const sections: ExamSection[] = useMemo(() => {
    const byId = new Map(localSections.map((s) => [s.sectionId, s]));
    return view.sections.map((s) => ({ ...s, questions: byId.get(s.id)?.questions ?? s.questions }));
  }, [view.sections, localSections]);

  const choose = useCallback(
    async (questionId: string, optionId: string | null) => {
      try {
        const answer = await recordAnswer(view.attemptId, questionId, optionId);
        setAnswers((prev) => ({ ...prev, [questionId]: answer }));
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

  /** Store sections the server just unlocked, then show the new one. */
  const unlocked = useCallback(
    async (newSections: ExamSection[], newFurthest: number, show: number) => {
      await saveSections(view.attemptId, view.examId, newSections, newFurthest);
      setLocalSections((prev) => {
        const byId = new Map(prev.map((s) => [s.sectionId, s]));
        for (const s of newSections) {
          if (s.questions) {
            byId.set(s.id, { sectionId: s.id, examId: view.examId, position: s.position, title: s.title, questions: s.questions });
          }
        }
        return [...byId.values()];
      });
      setFurthest(newFurthest);
      showSection(show);
    },
    [view.attemptId, view.examId, showSection],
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
    furthest,
    current,
    sealed,
    /** What the timer counts from: the sync engine's latest server-clock reading. */
    clock: engine ? sync.clock : pageClock,
    sync,
    choose,
    submit,
    showSection,
    unlocked,
    takeOver,
  };
}
