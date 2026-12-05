"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createExam, type ActionResult } from "./actions";

export function NewExamForm() {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(createExam, null);

  return (
    <form action={action} className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <div className="flex flex-1 flex-col gap-2">
        <Label htmlFor="new-title">Title</Label>
        <Input id="new-title" name="title" placeholder="e.g. Physics Midterm" required />
      </div>
      <div className="flex flex-col gap-2 sm:w-36">
        <Label htmlFor="new-duration">Duration (min)</Label>
        <Input id="new-duration" name="durationMinutes" type="number" min={1} max={600} defaultValue={30} required />
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Creating…" : "Create exam"}
      </Button>
      {state && !state.ok && (
        <p role="alert" className="text-sm text-destructive sm:basis-full">
          {state.error}
        </p>
      )}
    </form>
  );
}
