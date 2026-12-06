import { Hero } from "@/components/home/hero";
import { getCurrentUser, homeFor } from "@/lib/auth";

// Public, signed in or not. A signed-in visitor gets a link to their own area
// instead of "Log in" (convenience only: every protected page, action and API
// route checks the session and role on the server).
export default async function Home() {
  const user = await getCurrentUser();
  const home = user ? { href: homeFor(user.role), label: user.role === "admin" ? "Admin Panel" : "My Exams" } : null;

  return (
    <main className="flex flex-1 flex-col">
      <Hero home={home} />
    </main>
  );
}
