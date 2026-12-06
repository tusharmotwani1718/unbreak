import { redirect } from "next/navigation";
import { Hero } from "@/components/home/hero";
import { getCurrentUser, homeFor } from "@/lib/auth";

export default async function Home() {
  const user = await getCurrentUser();
  if (user) redirect(homeFor(user.role));

  return (
    <main className="flex flex-1 flex-col">
      <Hero />
    </main>
  );
}
