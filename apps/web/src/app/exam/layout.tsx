import { requireRole } from "@/lib/auth";

// The exam page brings its own header (timer, submit), so no app chrome here.
export default async function ExamLayout({ children }: LayoutProps<"/exam">) {
  await requireRole("student");
  return <div className="flex flex-1 flex-col">{children}</div>;
}
