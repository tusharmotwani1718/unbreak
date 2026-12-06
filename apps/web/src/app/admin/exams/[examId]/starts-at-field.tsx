"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** "2026-12-06T10:00" in the admin's own timezone, for a datetime-local input. */
function toLocalInput(iso: string) {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Optional scheduled start. A datetime-local value has no timezone and the
 * server can't know the admin's, so the browser turns it into an exact UTC
 * instant in a hidden field.
 */
export function StartsAtField({ defaultValue }: { defaultValue: string | null }) {
  const [local, setLocal] = useState(() => (defaultValue ? toLocalInput(defaultValue) : ""));
  const iso = local ? new Date(local).toISOString() : "";

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="startsAtLocal">Starts at (optional)</Label>
      <div className="flex gap-2 sm:w-80">
        <Input
          id="startsAtLocal"
          type="datetime-local"
          value={local}
          onChange={(e) => setLocal(e.target.value)}
          // Server and browser may render this in different timezones; the browser's value wins.
          suppressHydrationWarning
        />
        {local && (
          <Button type="button" variant="ghost" onClick={() => setLocal("")}>
            Clear
          </Button>
        )}
      </div>
      <input type="hidden" name="startsAt" value={iso} />
      <p className="text-xs text-muted-foreground">
        Empty: students can start any time. With a start time, the lobby opens 15 minutes before, sections download to
        each device encrypted, and everyone finishes at start + duration.
      </p>
    </div>
  );
}
