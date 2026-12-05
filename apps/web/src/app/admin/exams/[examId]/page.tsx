import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getExamTree } from "@/lib/data/exams";
import { ExamEditor } from "./exam-editor";

export default async function ExamEditorPage({ params }: PageProps<"/admin/exams/[examId]">) {
  const { examId } = await params;
  if (!z.uuid().safeParse(examId).success) notFound();

  const exam = await getExamTree(examId);
  if (!exam) notFound();

  return (
    <div className="flex flex-col gap-6">
      <Link href="/admin" className="text-sm text-muted-foreground hover:text-foreground">
        ← All exams
      </Link>
      <ExamEditor exam={exam} />
    </div>
  );
}
