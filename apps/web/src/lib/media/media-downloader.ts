import type { MediaVariant } from "@unbreak/shared";
import { mediaKey, putMedia, storedMedia } from "@/lib/local/media-store";
import { THROUGHPUT } from "@/lib/network/config";
import { networkMonitor } from "@/lib/network/monitor";
import { trackedFetch } from "@/lib/network/tracked-fetch";
import type { Mode } from "@/lib/network/types";
import { UPGRADE } from "./upgrade-policy";

// Downloads question images onto the device (step 9), encrypted, one file at
// a time. What comes next, in order:
//
//   1. low-res of a section the student needs now (needSection), the image on
//      screen first (focus)
//   2. low-res of every other section, but only once the section boxes are
//      all here (setHold): questions matter more than pictures
//   3. high-res of the current section, only while the upgrade policy allows
//      it and only files within its size limit (setUpgrade); if it stops
//      allowing it mid-download, that download is cancelled, and one that
//      turns out too slow is cut short (the monitor is half-blind while a
//      download runs, and high-res is the least important thing on the line)
//
// The network mode is checked before every file: offline pauses everything,
// constrained leaves a gap between files. Every file is stored as soon as it
// arrives, so an interrupted download just resumes.

export type WantedMedia = { id: string; sectionId: string; position: number; lowBytes: number; highBytes: number };

export type MediaState = {
  lowTotal: number;
  lowHave: number;
  /** Files on this device, as "<mediaId>:<variant>". */
  have: string[];
  current: { id: string; variant: MediaVariant } | null;
  paused: "offline" | "waiting-for-sections" | "not-open" | null;
  error: string | null;
  upgrade: { sectionId: string | null; allowed: boolean; maxBytes: number | null; reason: string };
};

const CONSTRAINED_GAP_MS = 2_000;
const RETRY_MS = 3_000;
const NOT_OPEN_RETRY_MS = 15_000;
/** The server refused high-res (section not reached yet, as far as it knows): ask again after this. */
const LOCKED_RETRY_MS = 10_000;
/** An upgrade was cut short as too slow: leave that file alone for this long. */
const TOO_SLOW_RETRY_MS = 30_000;
/**
 * Judge a download's speed only after this long, and after enough bytes for
 * the monitor to accept them as a bandwidth reading (otherwise an older,
 * faster reading would keep the policy optimistic).
 */
const PROJECT_AFTER_MS = 1_000;
const PROJECT_AFTER_BYTES = THROUGHPUT.minBytes;
const FILE_TIMEOUT_MS = 30_000;

type Job = { media: WantedMedia; variant: MediaVariant };
type Fetched = { ok: true; data: ArrayBuffer } | { ok: false; code: string; error: string };

export class MediaDownloader {
  private wanted: WantedMedia[];
  private have = new Set<string>();
  /** Files the server says don't exist (an image replaced since this page loaded). */
  private gone = new Set<string>();
  /** Files not to ask for before a time (refused, or too slow last time). */
  private notBefore = new Map<string, number>();
  private needed: string[] = [];
  private focused: string | null = null;
  private hold = true;
  private mode: Mode | null = null;
  private upgrade: MediaState["upgrade"] = { sectionId: null, allowed: false, maxBytes: 0, reason: "not started" };
  private running = false;
  private stopped = false;
  private inFlight: { job: Job; abort: AbortController } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private state: MediaState;
  private listeners = new Set<() => void>();

  constructor(
    private readonly examId: string,
    media: WantedMedia[],
  ) {
    this.wanted = [...media].sort((a, b) => a.position - b.position);
    this.state = {
      lowTotal: media.length,
      lowHave: 0,
      have: [],
      current: null,
      paused: null,
      error: null,
      upgrade: this.upgrade,
    };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getState = () => this.state;

  private set(patch: Partial<MediaState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  async start() {
    this.have = await storedMedia(this.examId);
    this.recount();
    this.kick();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.inFlight?.abort.abort();
  }

  setMode(mode: Mode | null) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode === "offline") this.inFlight?.abort.abort();
    this.kick();
  }

  /** Hold back the general low-res download (while section boxes are still downloading). */
  setHold(hold: boolean) {
    if (hold === this.hold) return;
    this.hold = hold;
    this.kick();
  }

  /** The student is in this section: its low-res images jump the queue. */
  needSection(sectionId: string) {
    if (this.needed[0] === sectionId) return;
    this.needed = [sectionId, ...this.needed.filter((id) => id !== sectionId)];
    this.kick();
  }

  /** This image is on screen: first in line, for low-res and for the upgrade. */
  focus(mediaId: string) {
    if (this.focused === mediaId) return;
    this.focused = mediaId;
    this.kick();
  }

  /** Which section to upgrade to high-res, and what the upgrade policy allows right now. */
  setUpgrade(sectionId: string | null, allowed: boolean, maxBytes: number | null, reason: string) {
    const u = this.upgrade;
    if (u.sectionId === sectionId && u.allowed === allowed && u.maxBytes === maxBytes && u.reason === reason) return;
    this.upgrade = { sectionId, allowed, maxBytes, reason };
    this.set({ upgrade: this.upgrade });
    // Stop an upgrade that's no longer wanted (cautious mode, another section…).
    const job = this.inFlight?.job;
    if (job?.variant === "high" && (!allowed || job.media.sectionId !== sectionId)) this.inFlight?.abort.abort();
    this.kick();
  }

  /** Next high-res file of the section being upgraded. */
  private nextUpgrade(sectionId: string | null): WantedMedia | null {
    if (!sectionId) return null;
    const max = this.upgrade.maxBytes;
    return this.missing("high", (m) => m.sectionId === sectionId && (max === null || m.highBytes <= max))[0] ?? null;
  }

  private recount() {
    const lowHave = this.wanted.filter((m) => this.have.has(mediaKey(m.id, "low"))).length;
    this.set({ lowHave, have: [...this.have] });
  }

  /** Files of this variant not on the device yet, the focused image first. */
  private missing(variant: MediaVariant, filter: (m: WantedMedia) => boolean): WantedMedia[] {
    const now = Date.now();
    const list = this.wanted.filter((m) => {
      const key = mediaKey(m.id, variant);
      return filter(m) && !this.have.has(key) && !this.gone.has(key) && (this.notBefore.get(key) ?? 0) <= now;
    });
    const i = list.findIndex((m) => m.id === this.focused);
    if (i > 0) list.unshift(...list.splice(i, 1));
    return list;
  }

  private next(): Job | null {
    for (const sectionId of this.needed) {
      const media = this.missing("low", (m) => m.sectionId === sectionId)[0];
      if (media) return { media, variant: "low" };
    }
    if (!this.hold) {
      const media = this.missing("low", () => true)[0];
      if (media) return { media, variant: "low" };
    }
    if (this.upgrade.allowed) {
      const media = this.nextUpgrade(this.upgrade.sectionId);
      if (media) return { media, variant: "high" };
    }
    return null;
  }

  private kick() {
    if (this.running || this.stopped) return;
    clearTimeout(this.timer);
    void this.pump();
  }

  private retryIn(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.kick(), ms);
  }

  private async pump() {
    this.running = true;
    try {
      while (!this.stopped) {
        if (this.mode === "offline") {
          this.set({ paused: "offline" }); // setMode() resumes
          return;
        }
        const now = Date.now();
        for (const [k, until] of this.notBefore) if (until <= now) this.notBefore.delete(k);
        const job = this.next();
        if (!job) {
          const lowLeft = this.missing("low", () => true).length > 0;
          this.set({ paused: lowLeft && this.hold ? "waiting-for-sections" : null });
          // A refused upgrade becomes askable again later.
          const soonest = Math.min(...this.notBefore.values());
          if (Number.isFinite(soonest)) this.retryIn(Math.max(0, soonest - Date.now()) + 50);
          return;
        }

        const key = mediaKey(job.media.id, job.variant);
        this.set({ current: { id: job.media.id, variant: job.variant }, paused: null });
        const reply = await this.fetchFile(job);
        this.set({ current: null });

        if (reply.ok) {
          await putMedia({
            mediaId: job.media.id,
            variant: job.variant,
            examId: this.examId,
            sectionId: job.media.sectionId,
            data: reply.data,
          });
          this.have.add(key);
          this.recount();
          this.set({ error: null });
          if (this.mode === "constrained") await new Promise((r) => setTimeout(r, CONSTRAINED_GAP_MS));
          continue;
        }

        switch (reply.code) {
          case "CANCELLED":
            continue; // the plan changed; pick the next job under the new plan
          case "MEDIA_NOT_FOUND":
            this.gone.add(key);
            continue;
          case "SECTION_LOCKED":
            this.notBefore.set(key, Date.now() + LOCKED_RETRY_MS);
            continue;
          case "TOO_SLOW":
            this.notBefore.set(key, Date.now() + TOO_SLOW_RETRY_MS);
            this.set({ error: reply.error });
            continue;
          case "LOBBY_NOT_OPEN":
          case "NO_ATTEMPT":
            this.set({ paused: "not-open", error: reply.error });
            this.retryIn(NOT_OPEN_RETRY_MS);
            return;
          default:
            this.set({ error: reply.error });
            this.retryIn(RETRY_MS);
            return;
        }
      }
    } finally {
      this.running = false;
    }
  }

  /**
   * Read a response body. For an upgrade (budget given): once a second of it
   * has arrived, project the total time, and cancel if it's over budget, or
   * when the budget runs out. The bytes that did arrive still tell the
   * monitor the bandwidth, so the policy stops picking files this big.
   */
  private async readBody(response: Response, expected: number, budget: AbortController | null): Promise<ArrayBuffer | "too-slow"> {
    if (!budget || !response.body) return response.arrayBuffer();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    const started = performance.now();
    const limitMs = UPGRADE.abortAfterSeconds * 1000;
    const tooSlow = () => {
      const ms = performance.now() - started;
      networkMonitor.report({ type: "transfer", bytes: received, ms, at: Date.now() });
      budget.abort();
      return "too-slow" as const;
    };
    const deadline = setTimeout(() => void reader.cancel().catch(() => {}), limitMs);
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        const ms = performance.now() - started;
        if (ms >= limitMs) return tooSlow();
        const judge = ms >= PROJECT_AFTER_MS && received >= PROJECT_AFTER_BYTES && received < expected;
        if (judge && (expected / received) * ms > limitMs) return tooSlow();
      }
      if (received < expected && performance.now() - started >= limitMs) return tooSlow(); // the deadline cancelled the read
    } finally {
      clearTimeout(deadline);
    }
    const out = new Uint8Array(received);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.byteLength;
    }
    return out.buffer;
  }

  private async fetchFile(job: Job): Promise<Fetched> {
    const abort = new AbortController();
    this.inFlight = { job, abort };
    // Pings during a download may queue behind it: the monitor flags them.
    networkMonitor.downloadStarted();
    try {
      const result = await trackedFetch(`/api/media/${job.media.id}/${job.variant}`, {
        cache: "no-store",
        timeoutMs: FILE_TIMEOUT_MS,
        signal: abort.signal,
      });
      if (result.outcome === "cancelled") return { ok: false, code: "CANCELLED", error: "Cancelled." };
      const response = result.response;
      if (!response) return { ok: false, code: "NETWORK", error: "No connection." };
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { code?: string; error?: string } | null;
        return { ok: false, code: body?.code ?? "SERVER_ERROR", error: body?.error ?? "Couldn't download an image." };
      }
      const expected = job.variant === "low" ? job.media.lowBytes : job.media.highBytes;
      const data = await this.readBody(response, expected, job.variant === "high" ? abort : null);
      if (data === "too-slow") return { ok: false, code: "TOO_SLOW", error: "A high-res image was too slow; kept the preview." };
      if (data.byteLength !== expected) return { ok: false, code: "INCOMPLETE", error: "An image download was cut off." };
      return { ok: true, data };
    } catch {
      // The body was cut off, or cancelled mid-way (by a plan change).
      return abort.signal.aborted
        ? { ok: false, code: "CANCELLED", error: "Cancelled." }
        : { ok: false, code: "INCOMPLETE", error: "An image download was cut off." };
    } finally {
      networkMonitor.downloadEnded();
      this.inFlight = null;
    }
  }
}
