import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { getCurrentUser, homeFor } from "@/lib/auth";

export default async function Home() {
  const user = await getCurrentUser();
  if (user) redirect(homeFor(user.role));

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-4 text-center">
      <h1 className="text-4xl font-semibold tracking-tight">Unbreak</h1>
      <p className="max-w-md text-muted-foreground">
        An exam platform that keeps working through bad networks and full outages.
      </p>
      <div className="flex gap-3">
        <Button nativeButton={false} render={<Link href="/login" />}>Sign in</Button>
        <Button variant="outline" nativeButton={false} render={<Link href="/signup" />}>
          Create account
        </Button>
      </div>
    </main>
  );
}
