import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser, homeFor } from "@/lib/auth";

// Sign in / sign up shell: one large card, a tinted panel with the
// illustration on the left (large screens), the form on the right.

export default async function AuthLayout({ children }: LayoutProps<"/">) {
  const user = await getCurrentUser();
  if (user) redirect(homeFor(user.role));

  return (
    <main className="relative isolate flex min-h-svh items-center justify-center p-4 sm:p-8">
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_left,color-mix(in_oklab,var(--primary)_22%,transparent),transparent_60%),radial-gradient(ellipse_at_bottom_right,color-mix(in_oklab,var(--primary)_14%,transparent),transparent_55%)]"
      />
      <div className="grid w-full max-w-6xl overflow-hidden rounded-[2rem] border bg-card shadow-xl lg:min-h-[42rem] lg:grid-cols-[1.05fr_1fr]">
        <aside className="hidden flex-col bg-[color-mix(in_oklab,var(--primary)_10%,var(--card))] px-12 pt-12 lg:flex">
          <Link href="/" className="text-2xl font-semibold tracking-tight">
            Unbreak
          </Link>
          <h1 className="mt-14 text-5xl leading-[1.1] font-medium tracking-tight">
            Your progress, safe
            <br />
            in <span className="text-[#006239] dark:text-primary">any network</span>
          </h1>
          <Image
            src="/assets/vectors/study.svg"
            alt=""
            width={750}
            height={500}
            unoptimized
            priority
            className="mt-auto w-full max-w-xl self-center"
          />
        </aside>

        <section className="flex flex-col px-6 py-10 sm:px-12 lg:px-20">
          <Link href="/" className="text-xl font-semibold tracking-tight lg:hidden">
            Unbreak
          </Link>
          <div className="mx-auto my-auto w-full max-w-sm py-10">{children}</div>
          <p className="text-center text-xs text-foreground/45">© {new Date().getFullYear()} Unbreak</p>
        </section>
      </div>
    </main>
  );
}
