import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { listExams } from "@/lib/data/exams";
import { formatDuration, plural } from "@/lib/format";
import { NewExamForm } from "./new-exam-form";

export default async function AdminHome() {
  const exams = await listExams();

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Exams</h1>

      <Card>
        <CardHeader>
          <CardTitle>New exam</CardTitle>
          <CardDescription>Create it, then add sections and questions.</CardDescription>
        </CardHeader>
        <CardContent>
          <NewExamForm />
        </CardContent>
      </Card>

      {exams.length === 0 ? (
        <p className="text-muted-foreground">No exams yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {exams.map((exam) => (
            <li key={exam.id}>
              <Link
                href={`/admin/exams/${exam.id}`}
                className="flex flex-col gap-1 rounded-xl border p-4 transition-colors hover:bg-muted/50 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col gap-1">
                  <span className="font-medium">{exam.title}</span>
                  <span className="text-sm text-muted-foreground">
                    {formatDuration(exam.durationSeconds)} · {plural(exam.sectionCount, "section")} ·{" "}
                    {plural(exam.questionCount, "question")}
                  </span>
                </div>
                <Badge variant={exam.published ? "default" : "outline"}>
                  {exam.published ? "Published" : "Draft"}
                </Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
