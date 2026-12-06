import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { SignOutButton } from "@/components/sign-out-button";
import type { CurrentUser } from "@/lib/auth";

export function AppHeader({ user }: { user: CurrentUser }) {
  return (
    <header className="flex items-center justify-between border-b px-4 py-3 sm:px-6">
      <div className="flex items-center gap-2">
        <Link href="/" className="font-semibold tracking-tight">
          Unbreak
        </Link>
        <Badge variant="secondary">{user.role}</Badge>
      </div>
      <div className="flex items-center gap-3">
        <span className="hidden text-sm text-muted-foreground sm:inline">
          {user.fullName || user.email}
        </span>
        <SignOutButton />
      </div>
    </header>
  );
}
