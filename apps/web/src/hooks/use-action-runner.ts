"use client";

import { useTransition } from "react";
import { toast } from "sonner";

type Result = { ok: true } | { ok: false; error: string };

/**
 * Runs a server action inside a transition and toasts its error, if any.
 * Returns [pending, run]. `run` resolves to true when the action succeeded.
 */
export function useActionRunner() {
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<Result>, successMessage?: string): Promise<boolean> {
    return new Promise((resolve) => {
      startTransition(async () => {
        const result = await action();
        if (result.ok) {
          if (successMessage) toast.success(successMessage);
          resolve(true);
        } else {
          toast.error(result.error);
          resolve(false);
        }
      });
    });
  }

  return [pending, run] as const;
}
