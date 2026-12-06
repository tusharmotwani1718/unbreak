"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { QuestionOption } from "@unbreak/shared";
import { requireRole } from "@/lib/auth";
import { dbErrorMessage } from "@/lib/db-errors";
import { getExamTree } from "@/lib/data/exams";
import { mediaIdsUnder, removeMediaFiles } from "@/lib/data/media";
import { createAdminClient } from "@/lib/supabase/server";

export type ActionResult = { ok: true } | { ok: false; error: string };

const ok = (): ActionResult => ({ ok: true });
const fail = (error: string): ActionResult => ({ ok: false, error });

const MIN_OPTIONS = 2;
const MAX_OPTIONS = 6;

const examDetails = z.object({
  title: z.string().trim().min(1, "Title is required.").max(200),
  description: z.string().trim().max(2000).default(""),
  durationMinutes: z.coerce
    .number({ message: "Duration must be a number." })
    .int("Duration must be whole minutes.")
    .min(1, "Duration must be at least 1 minute.")
    .max(600, "Duration can be at most 600 minutes."),
  /** Scheduled start (ISO, set by the browser), or empty for an on-demand exam. */
  startsAt: z.union([z.literal(""), z.iso.datetime({ message: "Invalid start time." })]).optional(),
});

const uuid = z.uuid();

function firstIssue(error: z.ZodError) {
  return error.issues[0]?.message ?? "Invalid input.";
}

// ---------------------------------------------------------------------------
// Exams
// ---------------------------------------------------------------------------

export async function createExam(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const admin = await requireRole("admin");
  const parsed = examDetails.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const { data, error } = await createAdminClient()
    .from("exams")
    .insert({
      title: parsed.data.title,
      description: parsed.data.description,
      duration_seconds: parsed.data.durationMinutes * 60,
      starts_at: parsed.data.startsAt || null,
      created_by: admin.id,
    })
    .select("id")
    .single();
  if (error) return fail(dbErrorMessage(error));

  redirect(`/admin/exams/${data.id}`);
}

export async function updateExam(
  examId: string,
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requireRole("admin");
  if (!uuid.safeParse(examId).success) return fail("Invalid exam.");
  const parsed = examDetails.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const { error } = await createAdminClient()
    .from("exams")
    .update({
      title: parsed.data.title,
      description: parsed.data.description,
      duration_seconds: parsed.data.durationMinutes * 60,
      starts_at: parsed.data.startsAt || null,
    })
    .eq("id", examId);
  if (error) return fail(dbErrorMessage(error));

  refresh();
  return ok();
}

export async function setExamPublished(examId: string, published: boolean): Promise<ActionResult> {
  await requireRole("admin");
  if (!uuid.safeParse(examId).success) return fail("Invalid exam.");

  if (published) {
    const tree = await getExamTree(examId);
    if (!tree) return fail("Exam not found.");
    if (tree.sections.length === 0) return fail("Add at least one section before publishing.");
    const empty = tree.sections.find((s) => s.questions.length === 0);
    if (empty) return fail(`Section “${empty.title}” has no questions yet.`);
  }

  const { error } = await createAdminClient().from("exams").update({ published }).eq("id", examId);
  if (error) return fail(dbErrorMessage(error));

  refresh();
  return ok();
}

export async function deleteExam(examId: string): Promise<ActionResult> {
  await requireRole("admin");
  if (!uuid.safeParse(examId).success) return fail("Invalid exam.");

  const db = createAdminClient();
  const images = await mediaIdsUnder(db, { examId });
  const { error } = await db.from("exams").delete().eq("id", examId);
  if (error) return fail(dbErrorMessage(error));
  await removeMediaFiles(db, images);

  redirect("/admin");
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

const sectionTitle = z.string().trim().min(1, "Section title is required.").max(200);

export async function addSection(examId: string, title: string): Promise<ActionResult> {
  await requireRole("admin");
  if (!uuid.safeParse(examId).success) return fail("Invalid exam.");
  const parsed = sectionTitle.safeParse(title);
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const db = createAdminClient();
  const { data: last } = await db
    .from("sections")
    .select("position")
    .eq("exam_id", examId)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await db
    .from("sections")
    .insert({ exam_id: examId, title: parsed.data, position: (last?.position ?? 0) + 1 });
  if (error) return fail(dbErrorMessage(error));

  refresh();
  return ok();
}

export async function renameSection(sectionId: string, title: string): Promise<ActionResult> {
  await requireRole("admin");
  if (!uuid.safeParse(sectionId).success) return fail("Invalid section.");
  const parsed = sectionTitle.safeParse(title);
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const { error } = await createAdminClient().from("sections").update({ title: parsed.data }).eq("id", sectionId);
  if (error) return fail(dbErrorMessage(error));

  refresh();
  return ok();
}

export async function moveSection(sectionId: string, direction: -1 | 1): Promise<ActionResult> {
  await requireRole("admin");
  if (!uuid.safeParse(sectionId).success) return fail("Invalid section.");

  const { error } = await createAdminClient().rpc("move_section", {
    p_section_id: sectionId,
    p_direction: direction,
  });
  if (error) return fail(dbErrorMessage(error));

  refresh();
  return ok();
}

export async function deleteSection(sectionId: string): Promise<ActionResult> {
  await requireRole("admin");
  if (!uuid.safeParse(sectionId).success) return fail("Invalid section.");

  const db = createAdminClient();
  const images = await mediaIdsUnder(db, { sectionId });
  const { data, error } = await db.from("sections").delete().eq("id", sectionId).select("exam_id").maybeSingle();
  if (error) return fail(dbErrorMessage(error));
  await removeMediaFiles(db, images);
  if (data) {
    const { error: compactError } = await db.rpc("compact_positions", { p_exam_id: data.exam_id });
    if (compactError) return fail(dbErrorMessage(compactError));
  }

  refresh();
  return ok();
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

const questionInput = z.object({
  prompt: z.string().trim().min(1, "Question text is required.").max(5000),
  options: z
    .array(z.string().trim().min(1, "Options can't be empty.").max(1000))
    .min(MIN_OPTIONS, `Give at least ${MIN_OPTIONS} options.`)
    .max(MAX_OPTIONS, `At most ${MAX_OPTIONS} options.`),
});

export type QuestionInput = z.input<typeof questionInput>;

/** Option ids are letters by position: a, b, c… */
function toOptions(texts: string[]): QuestionOption[] {
  return texts.map((text, i) => ({ id: String.fromCharCode(97 + i), text }));
}

export async function saveQuestion(
  target: { sectionId: string } | { questionId: string },
  input: QuestionInput,
): Promise<ActionResult> {
  await requireRole("admin");
  const parsed = questionInput.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const db = createAdminClient();
  const fields = { prompt: parsed.data.prompt, options: toOptions(parsed.data.options) };

  if ("questionId" in target) {
    if (!uuid.safeParse(target.questionId).success) return fail("Invalid question.");
    const { error } = await db.from("questions").update(fields).eq("id", target.questionId);
    if (error) return fail(dbErrorMessage(error));
  } else {
    if (!uuid.safeParse(target.sectionId).success) return fail("Invalid section.");
    const { data: last } = await db
      .from("questions")
      .select("position")
      .eq("section_id", target.sectionId)
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle();
    const { error } = await db
      .from("questions")
      .insert({ ...fields, section_id: target.sectionId, position: (last?.position ?? 0) + 1 });
    if (error) return fail(dbErrorMessage(error));
  }

  refresh();
  return ok();
}

export async function moveQuestion(questionId: string, direction: -1 | 1): Promise<ActionResult> {
  await requireRole("admin");
  if (!uuid.safeParse(questionId).success) return fail("Invalid question.");

  const { error } = await createAdminClient().rpc("move_question", {
    p_question_id: questionId,
    p_direction: direction,
  });
  if (error) return fail(dbErrorMessage(error));

  refresh();
  return ok();
}

export async function deleteQuestion(questionId: string): Promise<ActionResult> {
  await requireRole("admin");
  if (!uuid.safeParse(questionId).success) return fail("Invalid question.");

  const db = createAdminClient();
  const images = await mediaIdsUnder(db, { questionId });
  const { data, error } = await db
    .from("questions")
    .delete()
    .eq("id", questionId)
    .select("section_id, sections(exam_id)")
    .maybeSingle();
  if (error) return fail(dbErrorMessage(error));
  await removeMediaFiles(db, images);
  if (data?.sections) {
    const { error: compactError } = await db.rpc("compact_positions", { p_exam_id: data.sections.exam_id });
    if (compactError) return fail(dbErrorMessage(compactError));
  }

  refresh();
  return ok();
}
