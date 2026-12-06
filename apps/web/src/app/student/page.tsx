import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { requireRole } from "@/lib/auth";
import { listStudentAttempts } from "@/lib/data/attempts";
import { listExams, type ExamSummary } from "@/lib/data/exams";
import { dbNow, examWindow } from "@/lib/data/lobby";
import { createAdminClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { formatDateTime, formatDuration, plural } from "@/lib/format";
import { StartButton } from "./start-button";

export default async function StudentHome() {
  const student = await requireRole("student");
  const [exams, attempts] = await Promise.all([
    listExams({ publishedOnly: true }),
    listStudentAttempts(student.id),
  ]);

  // Only decides which button to show (the database enforces the real times), but from the same clock.
  const now = await dbNow(createAdminClient());

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Your exams</h1>

      {exams.length === 0 && <p className="text-muted-foreground">No exams are available yet.</p>}

      <div className="grid gap-4 sm:grid-cols-2">
        {exams.map((exam) => {
          const mine = attempts.filter((a) => a.examId === exam.id);
          const inProgress = mine.find((a) => a.status === "in_progress");
          const finished = mine.filter((a) => a.status !== "in_progress");
          const last = finished[0];

          return (
            <Card key={exam.id}>
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <CardTitle>{exam.title}</CardTitle>
                  {inProgress && <Badge>In progress</Badge>}
                </div>
                {exam.description && <CardDescription>{exam.description}</CardDescription>}
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                {formatDuration(exam.durationSeconds)} · {plural(exam.sectionCount, "section")} ·{" "}
                {plural(exam.questionCount, "question")}
                {exam.startsAt && !inProgress && <p className="mt-1">Starts {formatDateTime(exam.startsAt)}</p>}
                {inProgress && <p className="mt-1">Ends at {formatDateTime(inProgress.deadlineAt)}</p>}
              </CardContent>
              <CardFooter className="mt-auto flex items-center justify-between gap-2">
                <ExamAction exam={exam} inProgress={Boolean(inProgress)} now={now} />
                {last && (
                  <Link href={`/exam/${last.id}`} className="text-sm text-muted-foreground hover:text-foreground">
                    {plural(finished.length, "past attempt")}
                  </Link>
                )}
              </CardFooter>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

/**
 * On-demand exam: Start. Scheduled exam: the lobby until it starts (sections
 * download there, encrypted); Start once it has (a late arrival downloads as
 * it goes); nothing once it has ended.
 */
function ExamAction({ exam, inProgress, now }: { exam: ExamSummary; inProgress: boolean; now: number }) {
  const window = examWindow(exam);
  if (inProgress || !window.startsAt || !window.endsAt) return <StartButton examId={exam.id} resume={inProgress} />;
  if (now >= Date.parse(window.endsAt)) return <span className="text-sm text-muted-foreground">Ended</span>;
  if (now >= Date.parse(window.startsAt)) return <StartButton examId={exam.id} resume={false} />;
  return (
    <Button nativeButton={false} render={<Link href={`/lobby/${exam.id}`} />}>
      Enter lobby
    </Button>
  );
}

