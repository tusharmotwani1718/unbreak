import Link from "next/link";
import type { Mode } from "@/lib/network/types";
import { modeDot } from "@/lib/network/mode-ui";
import { cn } from "@/lib/utils";

// Homepage hero: headline, two calls to action, and three cards fanned out
// at the bottom edge, each a moment the app keeps working through.

const pill = "inline-flex h-11 items-center justify-center rounded-full px-6 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** Where a signed-in visitor's own area is ("My Exams" / "Admin Panel"); null when signed out. */
export type HomeLink = { href: string; label: string } | null;

export function Hero({ home }: { home: HomeLink }) {
  return (
    <section className="relative isolate overflow-hidden">
      <Backdrop />

      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-5">
        <Link href="/" className="text-xl font-semibold tracking-tight">
          Unbreak
        </Link>
        <nav className="flex items-center gap-2">
          {home ? (
            <Link href={home.href} className={cn(pill, "h-10 bg-foreground px-5 text-background hover:bg-foreground/85")}>
              {home.label}
            </Link>
          ) : (
            <>
              <Link href="/login" className="rounded-full px-4 py-2 text-sm text-foreground/70 transition-colors hover:text-foreground">
                Log in
              </Link>
              <Link href="/signup" className={cn(pill, "h-10 bg-foreground px-5 text-background hover:bg-foreground/85")}>
                Get started
              </Link>
            </>
          )}
        </nav>
      </header>

      <div className="mx-auto flex max-w-5xl flex-col items-center px-6 pt-10 text-center sm:pt-16">
        <h1 className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-3 text-[2.75rem] leading-[1.05] font-medium tracking-tight text-balance duration-700 sm:text-6xl lg:text-[4.25rem]">
          Network outages shouldn’t stop your progress
        </h1>
        <p className="motion-safe:animate-in motion-safe:fade-in mt-6 max-w-2xl text-base text-balance text-foreground/65 duration-700 sm:text-lg">
          Exams keep going when the network flakes or drops. Unbreak predicts the outage and changes how the app behaves,
          so the experience stays seamless in every network mode.
        </p>
        <div className="motion-safe:animate-in motion-safe:fade-in mt-8 flex flex-wrap justify-center gap-3 duration-700">
          {home ? (
            <Link href={home.href} className={cn(pill, "bg-primary text-primary-foreground shadow-sm hover:bg-primary/85")}>
              {home.label === "Admin Panel" ? "Open the admin panel" : "Go to my exams"}
            </Link>
          ) : (
            <>
              <Link href="/signup" className={cn(pill, "bg-primary text-primary-foreground shadow-sm hover:bg-primary/85")}>
                Start an exam
              </Link>
              <Link href="/login" className={cn(pill, "border bg-card/80 backdrop-blur hover:bg-muted")}>
                Sign in
              </Link>
            </>
          )}
        </div>
      </div>

      <Cards />
    </section>
  );
}

/** Soft colour washes and a faint grid that fades out towards the edges. */
function Backdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
      <div className="absolute -bottom-40 -left-48 size-[44rem] rounded-full bg-primary/20 blur-3xl" />
      <div className="absolute top-10 -right-56 size-[38rem] rounded-full bg-chart-4/15 blur-3xl" />
      <div
        className="absolute inset-0 opacity-70"
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--border) 1px, transparent 1px), linear-gradient(to bottom, var(--border) 1px, transparent 1px)",
          backgroundSize: "72px 72px",
          maskImage: "radial-gradient(ellipse 70% 60% at 50% 55%, black 20%, transparent 75%)",
        }}
      />
    </div>
  );
}

type Moment = { mode: Mode; label: string; title: string; meta: [string, string] };

const MOMENTS: Moment[] = [
  { mode: "cautious", label: "Cautious", title: "Latency went high, app still works", meta: ["RTT 900 ms", "next section prefetched"] },
  { mode: "offline", label: "Offline", title: "Network went offline, app still works", meta: ["45 s offline", "7 answers saved on device"] },
  { mode: "normal", label: "Back online", title: "Progress is never lost", meta: ["14 changes synced", "0 lost"] },
];

/** Three cards fanned out, cut off by the hero's bottom edge. */
function Cards() {
  const [left, center, right] = MOMENTS;
  return (
    <div className="relative mt-14 flex h-60 justify-center overflow-hidden px-6 pt-6">
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-10 bg-gradient-to-t from-background to-transparent" />
      <div className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-10 flex items-start duration-1000">
        <MomentCard moment={left} className="-mr-10 hidden translate-y-6 -rotate-[8deg] pr-14 pl-6 sm:flex" />
        <MomentCard moment={center} featured className="z-10" />
        <MomentCard moment={right} className="-ml-10 hidden translate-y-6 rotate-[8deg] pr-6 pl-14 sm:flex" />
      </div>
    </div>
  );
}

function MomentCard({ moment, featured, className }: { moment: Moment; featured?: boolean; className?: string }) {
  return (
    <article
      className={cn(
        "flex shrink-0 flex-col items-center gap-5 rounded-3xl border px-7 pt-8 pb-16 text-center shadow-xl",
        featured
          ? "h-80 w-72 bg-[color-mix(in_oklab,var(--primary)_16%,var(--card))] ring-[6px] ring-card sm:w-80"
          : "h-72 w-64 bg-card",
        className,
      )}
    >
      <span className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1 text-xs font-medium">
        <span className={cn("size-2 rounded-full", modeDot(moment.mode))} />
        {moment.label}
      </span>
      <h2 className={cn("font-medium tracking-tight text-balance", featured ? "text-2xl" : "text-xl")}>{moment.title}</h2>
      <p className="flex flex-col items-center gap-x-2 gap-y-1 text-xs text-foreground/55 sm:flex-row">
        <span className="whitespace-nowrap">{moment.meta[0]}</span>
        <span className="hidden size-1 rounded-full bg-foreground/30 sm:block" />
        <span className="whitespace-nowrap">{moment.meta[1]}</span>
      </p>
    </article>
  );
}
