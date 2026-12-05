import "server-only";
import type { ExamQuestion, ExamSection, QuestionOption } from "@unbreak/shared";
import { createAdminClient } from "@/lib/supabase/server";

type Db = ReturnType<typeof createAdminClient>;

export type ExamSummary = {
  id: string;
  title: string;
  description: string;
  durationSeconds: number;
  published: boolean;
  sectionCount: number;
  questionCount: number;
};

export type ExamTree = Omit<ExamSummary, "sectionCount" | "questionCount"> & {
  sections: {
    id: string;
    title: string;
    position: number;
    questions: ExamQuestion[];
  }[];
};

const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;

/** Exams with section/question counts. Pass publishedOnly for the student view. */
export async function listExams(opts: { publishedOnly?: boolean } = {}): Promise<ExamSummary[]> {
  let query = createAdminClient()
    .from("exams")
    .select("id, title, description, duration_seconds, published, sections(id, questions(count))")
    .order("created_at", { ascending: false });
  if (opts.publishedOnly) query = query.eq("published", true);

  const { data, error } = await query;
  if (error) throw error;

  return data.map((e) => ({
    id: e.id,
    title: e.title,
    description: e.description,
    durationSeconds: e.duration_seconds,
    published: e.published,
    sectionCount: e.sections.length,
    questionCount: e.sections.reduce((n, s) => n + (s.questions[0]?.count ?? 0), 0),
  }));
}

/** Full exam content (sections + questions, ordered). Null if missing. */
export async function getExamTree(examId: string, db: Db = createAdminClient()): Promise<ExamTree | null> {
  const { data, error } = await db
    .from("exams")
    .select(
      "id, title, description, duration_seconds, published, sections(id, title, position, questions(id, position, prompt, options))",
    )
    .eq("id", examId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  return {
    id: data.id,
    title: data.title,
    description: data.description,
    durationSeconds: data.duration_seconds,
    published: data.published,
    sections: data.sections.sort(byPosition).map((s) => ({
      id: s.id,
      title: s.title,
      position: s.position,
      questions: s.questions.sort(byPosition).map((q) => ({
        id: q.id,
        position: q.position,
        prompt: q.prompt,
        options: q.options as QuestionOption[],
      })),
    })),
  };
}

/** Sections as the student sees them: questions only for unlocked ones. */
export function toStudentSections(tree: ExamTree, furthestSection: number): ExamSection[] {
  return tree.sections.map((s) => ({
    id: s.id,
    position: s.position,
    title: s.title,
    questionCount: s.questions.length,
    questions: s.position <= furthestSection ? s.questions : undefined,
  }));
}
