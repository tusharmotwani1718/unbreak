"use client";

import { signOut } from "@/app/(auth)/actions";
import { Button } from "@/components/ui/button";
import { clearSavedPages } from "@/components/service-worker";

export function SignOutButton() {
  return (
    <form action={signOut} onSubmit={clearSavedPages}>
      <Button type="submit" variant="outline" size="sm">
        Sign out
      </Button>
    </form>
  );
}
