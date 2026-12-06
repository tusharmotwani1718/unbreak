"use client";

import { useTransition } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { startAttempt } from "./actions";

/** Starts (or resumes) an attempt; the server action redirects to the exam page. */
export function StartButton({ examId, label, className }: { examId: string; label: string; className?: string }) {
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      className={className}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          // On success the action redirects to the exam page and never returns.
          const result = await startAttempt(examId);
          if (result && !result.ok) toast.error(result.error);
        })
      }
    >
      {pending ? "Opening…" : label}
      {pending ? <Loader2 className="size-4 animate-spin" /> : <ChevronRight className="size-4" />}
    </button>
  );
}
