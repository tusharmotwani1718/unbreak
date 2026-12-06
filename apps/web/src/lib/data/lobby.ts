import "server-only";
import { LOBBY_LEAD_SECONDS, type ExamSection } from "@unbreak/shared";
import { deriveSectionKey, sealSection, sectionVersion, toBase64, type SectionBox } from "@/lib/crypto/section-box";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import type { ExamTree } from "./exams";

type Db = ReturnType<typeof createAdminClient>;

// Server side of the lobby: who may download which boxes when, sealing a box
// for a student, and releasing a student's key for a section.

/** A scheduled exam's lobby opening and fixed end; nulls for an on-demand exam. */
export function examWindow(exam: { startsAt: string | null; durationSeconds: number }) {
  if (!exam.startsAt) return { lobbyOpensAt: null, startsAt: null, endsAt: null };
  const start = Date.parse(exam.startsAt);
  return {
    lobbyOpensAt: new Date(start - LOBBY_LEAD_SECONDS * 1000).toISOString(),
    startsAt: exam.startsAt,
    endsAt: new Date(start + exam.durationSeconds * 1000).toISOString(),
  };
}

/** The database clock (the one that enforces deadlines). */
export async function dbNow(db: Db): Promise<number> {
  const { data, error } = await db.rpc("server_now");
  if (error) throw error;
  return Date.parse(data);
}

/** Section list as the student sees it: titles, counts and content versions, never the questions. */
export async function studentSections(tree: ExamTree): Promise<ExamSection[]> {
  return Promise.all(
    tree.sections.map(async (s) => ({
      id: s.id,
      position: s.position,
      title: s.title,
      questionCount: s.questions.length,
      version: await sectionVersion(s.title, s.questions),
      media: s.media,
    })),
  );
}

export type LobbyRefusal = { status: number; code: string; error: string };

/**
 * May this student download this exam's boxes now?
 *   Scheduled exam: from the lobby's opening until the exam ends.
 *   On-demand exam: while the student has an attempt in progress.
 */
export async function lobbyAccess(
  db: Db,
  tree: Pick<ExamTree, "id" | "published" | "startsAt" | "durationSeconds">,
  studentId: string,
): Promise<LobbyRefusal | null> {
  if (!tree.published) return { status: 404, code: "EXAM_NOT_AVAILABLE", error: "This exam isn't available." };
  const window = examWindow(tree);
  if (window.lobbyOpensAt && window.endsAt) {
    const now = await dbNow(db);
    if (now < Date.parse(window.lobbyOpensAt)) {
      return { status: 403, code: "LOBBY_NOT_OPEN", error: "The lobby isn't open yet." };
    }
    if (now >= Date.parse(window.endsAt)) return { status: 403, code: "EXAM_ENDED", error: "This exam has ended." };
    return null;
  }
  const { data, error } = await db
    .from("attempts")
    .select("id")
    .eq("exam_id", tree.id)
    .eq("student_id", studentId)
    .eq("status", "in_progress")
    .maybeSingle();
  if (error) throw error;
  return data ? null : { status: 403, code: "NO_ATTEMPT", error: "Start the exam first." };
}

/** One section, encrypted with this student's key for it. */
export async function sealFor(studentId: string, tree: ExamTree, sectionId: string): Promise<SectionBox | null> {
  const section = tree.sections.find((s) => s.id === sectionId);
  if (!section) return null;
  const key = await deriveSectionKey(env.bundleKeySecret, studentId, section.id);
  return sealSection(
    key,
    {
      sectionId: section.id,
      examId: tree.id,
      position: section.position,
      title: section.title,
      questionCount: section.questions.length,
      version: await sectionVersion(section.title, section.questions),
    },
    section.questions,
  );
}

/** This student's key for a section, base64. Only call after the database agreed to release it. */
export async function releaseKey(studentId: string, sectionId: string): Promise<string> {
  return toBase64(await deriveSectionKey(env.bundleKeySecret, studentId, sectionId));
}
