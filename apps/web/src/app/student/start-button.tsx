"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { startAttempt } from "./actions";

export function StartButton({ examId, resume }: { examId: string; resume: boolean }) {
  const [pending, startTransition] = useTransition();

  return (
    <Button
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          // On success the action redirects to the exam page and never returns.
          const result = await startAttempt(examId);
          if (result && !result.ok) toast.error(result.error);
        })
      }
    >
      {pending ? "Opening…" : resume ? "Resume" : "Start exam"}
    </Button>
  );
}
