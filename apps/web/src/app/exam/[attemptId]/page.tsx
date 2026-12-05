import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Clock } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { requireRole } from "@/lib/auth";
import { getAttemptPage } from "@/lib/data/attempts";
import { formatDateTime } from "@/lib/format";
import { ExamRunner } from "./exam-runner";

export default async function ExamPage({ params }: PageProps<"/exam/[attemptId]">) {
  const { attemptId } = await params;
  if (!z.uuid().safeParse(attemptId).success) notFound();

  const student = await requireRole("student");
  const page = await getAttemptPage(attemptId, student.id);
  if (page.kind === "not_found") notFound();

  if (page.kind === "running") {
    // key: a fresh runner per attempt (so state never leaks between attempts).
    return <ExamRunner key={page.view.attemptId} view={page.view} />;
  }

  const { attempt, examTitle, answered, total } = page;
  const submitted = attempt.status === "submitted";

  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="flex items-center gap-2">
            {submitted ? (
              <CheckCircle2 className="size-5 text-primary" />
            ) : (
              <Clock className="size-5 text-muted-foreground" />
            )}
            <CardTitle>{submitted ? "Exam submitted" : "Time's up"}</CardTitle>
          </div>
          <CardDescription>{examTitle}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-1 text-sm">
          <p>
            You answered <strong>{answered}</strong> of {total} questions.
          </p>
          <p className="text-muted-foreground">
            {submitted && attempt.submittedAt
              ? `Submitted ${formatDateTime(attempt.submittedAt)}`
              : `Ended ${formatDateTime(attempt.deadlineAt)}. Your saved answers were recorded.`}
          </p>
          {attempt.hashMatches !== null && (
            <p className={attempt.hashMatches ? "text-muted-foreground" : "text-destructive"}>
              {attempt.hashMatches
                ? "Answer sheet verified: this device and the server hold the same answers."
                : "Answer sheet mismatch: the server's copy differs from what the device submitted."}
            </p>
          )}
        </CardContent>
        <CardFooter>
          <Button nativeButton={false} render={<Link href="/student" />}>
            Back to exams
          </Button>
        </CardFooter>
      </Card>
    </main>
  );
}
