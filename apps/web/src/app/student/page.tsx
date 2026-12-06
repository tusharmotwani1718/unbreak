import { requireRole } from "@/lib/auth";
import { listStudentAttempts } from "@/lib/data/attempts";
import { listExams } from "@/lib/data/exams";
import { dbNow } from "@/lib/data/lobby";
import { plural } from "@/lib/format";
import { createAdminClient } from "@/lib/supabase/server";
import { ExamCard, examStatus, STATUS_ORDER } from "./exam-card";

export default async function StudentHome() {
  const student = await requireRole("student");
  const [exams, attempts] = await Promise.all([listExams({ publishedOnly: true }), listStudentAttempts(student.id)]);

  // Only decides what each card offers (the database enforces the real times), but from the same clock.
  const now = await dbNow(createAdminClient());
  const rank = (s: ReturnType<typeof examStatus>) => STATUS_ORDER.indexOf(s);
  const cards = exams
    .map((exam) => {
      const mine = attempts.filter((a) => a.examId === exam.id);
      return { exam, mine, status: examStatus(exam, mine, now) };
    })
    .sort((a, b) => rank(a.status) - rank(b.status)); // stable: newest exams first within a status

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Examinations</h1>
        <p className="text-sm text-foreground/55">
          {exams.length ? plural(exams.length, "exam") + " available to you" : "No exams are available yet."}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(({ exam, mine }) => (
          <ExamCard key={exam.id} exam={exam} attempts={mine} now={now} />
        ))}
      </div>
    </div>
  );
}
