import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { getExamTree } from "@/lib/data/exams";
import { dbNow, examWindow, studentSections } from "@/lib/data/lobby";
import { createAdminClient } from "@/lib/supabase/server";
import { LobbyClient } from "./lobby-client";

// The lobby of a scheduled exam: from 15 minutes before the start, the
// device downloads every section encrypted, so the exam can run with little
// or no network once it starts. Nothing here is readable until keys arrive.

export default async function LobbyPage({ params }: PageProps<"/lobby/[examId]">) {
  const { examId } = await params;
  if (!z.uuid().safeParse(examId).success) notFound();
  const student = await requireRole("student");

  const db = createAdminClient();
  const tree = await getExamTree(examId, db);
  if (!tree || !tree.published) notFound();
  if (!tree.startsAt) redirect("/student"); // on-demand exams have no lobby

  const { data: attempt } = await db
    .from("attempts")
    .select("id")
    .eq("exam_id", examId)
    .eq("student_id", student.id)
    .eq("status", "in_progress")
    .maybeSingle();
  if (attempt) redirect(`/exam/${attempt.id}`);

  const window = examWindow(tree);
  return (
    <LobbyClient
      exam={{ id: tree.id, title: tree.title, durationSeconds: tree.durationSeconds }}
      window={{ lobbyOpensAt: window.lobbyOpensAt!, startsAt: window.startsAt!, endsAt: window.endsAt! }}
      sections={await studentSections(tree)}
      studentId={student.id}
      serverNow={new Date(await dbNow(db)).toISOString()}
    />
  );
}
