import type { SectionBox } from "@/lib/crypto/section-box";
import { getBoxes, putBox } from "@/lib/local/box-store";
import type { LocalBox } from "@/lib/local/db";
import { networkMonitor } from "@/lib/network/monitor";
import { trackedFetch } from "@/lib/network/tracked-fetch";
import type { Mode } from "@/lib/network/types";

// Downloads an exam's encrypted section boxes onto the device: in the lobby
// before the exam, or in the background after a late start. One box per
// request, one request at a time, and the network mode is checked between
// boxes, so the plan adjusts mid-download:
//
//   normal / cautious / recovery   back to back
//   constrained                    a pause between boxes (leave room for answers)
//   offline                        paused; resumes when the mode changes
//
// A box the student needs right now (need()) jumps the queue. Interrupted
// downloads simply resume: every box is stored as soon as it arrives.

export type WantedSection = { id: string; position: number; version: string };

export type DownloadState = {
  total: number;
  /** Up-to-date boxes on this device. */
  have: number;
  /** Which sections those are. */
  ready: string[];
  /** Section being downloaded right now. */
  current: string | null;
  paused: "offline" | "not-open" | null;
  error: string | null;
  /** Server clock from the last box reply (the lobby re-anchors its countdown with it). */
  serverNow: string | null;
};

const CONSTRAINED_GAP_MS = 2_000;
const RETRY_MS = 3_000;
const NOT_OPEN_RETRY_MS = 15_000;
const BOX_TIMEOUT_MS = 20_000;

type BoxReply = { ok: true; box: SectionBox; serverNow: string } | { ok: false; code: string; error: string };

export class BoxDownloader {
  private boxes = new Map<string, LocalBox>();
  private wanted: Map<string, WantedSection>;
  private priority: string[] = [];
  private waiters = new Map<string, ((box: LocalBox) => void)[]>();
  private mode: Mode | null = null;
  private running = false;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private state: DownloadState;
  private listeners = new Set<() => void>();

  constructor(
    private readonly examId: string,
    private readonly ownerId: string,
    sections: WantedSection[],
    private readonly onBox?: (box: LocalBox) => void,
  ) {
    this.wanted = new Map(sections.map((s) => [s.id, s]));
    this.state = { total: sections.length, have: 0, ready: [], current: null, paused: null, error: null, serverNow: null };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getState = () => this.state;

  private set(patch: Partial<DownloadState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** Load what's already on the device, then fetch the rest. */
  async start(): Promise<LocalBox[]> {
    const existing = await getBoxes(this.examId, this.ownerId);
    for (const box of existing) this.boxes.set(box.sectionId, box);
    this.recount();
    void this.pump();
    return existing;
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  setMode(mode: Mode | null) {
    const was = this.mode;
    this.mode = mode;
    if (was === "offline" && mode !== "offline") {
      clearTimeout(this.timer);
      void this.pump();
    }
  }

  /** The server reported a newer content version (with a key): that box must be fetched again. */
  setVersion(sectionId: string, version: string) {
    const w = this.wanted.get(sectionId);
    if (w && w.version !== version) {
      this.wanted.set(sectionId, { ...w, version });
      this.recount();
    }
  }

  /** The up-to-date box for a section, downloading it first if needed. */
  need(sectionId: string): Promise<LocalBox> {
    const box = this.boxes.get(sectionId);
    if (box && this.fresh(sectionId)) return Promise.resolve(box);
    this.priority = [sectionId, ...this.priority.filter((id) => id !== sectionId)];
    const promise = new Promise<LocalBox>((resolve) => {
      this.waiters.set(sectionId, [...(this.waiters.get(sectionId) ?? []), resolve]);
    });
    clearTimeout(this.timer);
    void this.pump();
    return promise;
  }

  private fresh(sectionId: string) {
    const box = this.boxes.get(sectionId);
    return box !== undefined && box.version === this.wanted.get(sectionId)?.version;
  }

  private recount() {
    const ready = [...this.wanted.keys()].filter((id) => this.fresh(id));
    this.set({ have: ready.length, ready, total: this.wanted.size });
  }

  private next(): string | null {
    this.priority = this.priority.filter((id) => !this.fresh(id));
    if (this.priority.length) return this.priority[0];
    const missing = [...this.wanted.values()].filter((w) => !this.fresh(w.id)).sort((a, b) => a.position - b.position);
    return missing[0]?.id ?? null;
  }

  private async pump() {
    if (this.running || this.stopped) return;
    this.running = true;
    try {
      while (!this.stopped) {
        const id = this.next();
        if (!id) {
          this.set({ paused: null, error: null });
          return;
        }
        if (this.mode === "offline") {
          this.set({ paused: "offline" }); // setMode() resumes
          return;
        }

        this.set({ current: id, paused: null });
        const reply = await this.fetchBox(id);
        this.set({ current: null });

        if (reply.ok) {
          const local = await putBox(reply.box, this.ownerId);
          this.boxes.set(id, local);
          // The server just sealed it, so this is the current version (the page's list may be older).
          this.setVersion(id, reply.box.version);
          this.recount();
          this.set({ error: null, serverNow: reply.serverNow });
          this.waiters.get(id)?.forEach((resolve) => resolve(local));
          this.waiters.delete(id);
          this.onBox?.(local);
          if (this.mode === "constrained") await new Promise((r) => setTimeout(r, CONSTRAINED_GAP_MS));
          continue;
        }

        if (reply.code === "LOBBY_NOT_OPEN" || reply.code === "NO_ATTEMPT") {
          this.set({ paused: "not-open", error: reply.error });
          this.timer = setTimeout(() => void this.pump(), NOT_OPEN_RETRY_MS);
        } else {
          this.set({ error: reply.error });
          this.timer = setTimeout(() => void this.pump(), RETRY_MS);
        }
        return;
      }
    } finally {
      this.running = false;
    }
  }

  private async fetchBox(sectionId: string): Promise<BoxReply> {
    // Pings during a download may queue behind it: the monitor flags them.
    networkMonitor.downloadStarted();
    try {
      const result = await trackedFetch(`/api/lobby/${this.examId}/sections/${sectionId}`, {
        cache: "no-store",
        timeoutMs: BOX_TIMEOUT_MS,
      });
      if (!result.response) return { ok: false, code: "NETWORK", error: "No connection." };
      try {
        return (await result.response.json()) as BoxReply;
      } catch {
        return { ok: false, code: "NETWORK", error: "The download was cut off." };
      }
    } finally {
      networkMonitor.downloadEnded();
    }
  }
}
