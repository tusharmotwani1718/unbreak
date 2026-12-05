import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { requireRole } from "@/lib/auth";
import { listStudentAttempts } from "@/lib/data/attempts";
import { listExams } from "@/lib/data/exams";
import { formatDateTime, formatDuration, plural } from "@/lib/format";
import { StartButton } from "./start-button";

export default async function StudentHome() {
  const student = await requireRole("student");
  const [exams, attempts] = await Promise.all([
    listExams({ publishedOnly: true }),
    listStudentAttempts(student.id),
  ]);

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
                {inProgress && <p className="mt-1">Ends at {formatDateTime(inProgress.deadlineAt)}</p>}
              </CardContent>
              <CardFooter className="mt-auto flex items-center justify-between gap-2">
                <StartButton examId={exam.id} resume={Boolean(inProgress)} />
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
