# Unbreak

An offline-first exam platform: students keep taking an exam through bad networks
and full outages. See `specs/` for the product spec and build order.

## Layout

```
apps/web          Next.js app (UI + API routes). The ONLY thing the browser talks to.
packages/shared   Types shared by the app and scripts (incl. generated DB types)
supabase/         Supabase CLI config + migrations (pushed to the cloud project)
infra/toxiproxy   Toxiproxy config (network degradation for testing and the demo)
scripts/          Seed and env helpers
```

## How traffic flows

```
browser ──► :8080 Toxiproxy ──► :3000 Next.js ──► Supabase (cloud)
               ▲
               └── toxics added through the admin API on :8474
```

The browser never calls Supabase directly, so every request a student makes goes
through the simulated network. Tables have RLS on with no policies; only the
server's service-role client can read or write, after checking the user.

## First-time setup

Requires: bun, Docker, Supabase CLI, and a Supabase cloud project.

```bash
bun install
cp apps/web/.env.example apps/web/.env.local   # fill in URL + keys from the dashboard
supabase login
supabase link --project-ref <project-ref>
bun run db:push         # apply migrations to the cloud DB
bun run db:seed         # demo users + a sample exam
bun run docker:up       # local Docker services (Toxiproxy)
bun run dev             # Next.js on :3000
```

In the Supabase dashboard, turn off **Authentication → Sign In / Providers →
Email → Confirm email**, so student sign-ups can log in straight away.

Open **http://localhost:8080** (through Toxiproxy). :3000 also works for
debugging without the proxy.

Demo accounts (password `password123`): `admin@unbreak.dev`, `student@unbreak.dev`.

## Useful commands

```bash
bun run docker:down     # stop local Docker services
bun run db:push         # apply new migrations to the cloud DB
bun run db:types        # regenerate packages/shared/src/database.types.ts
bun run typecheck
```

## Demo and proof (step 10)

**Examiner dashboard:** open an exam in the admin area and click **Live dashboard**
(`/admin/exams/<id>/live`). One row per student: status, the network mode their device
reports, changes still waiting on the device, section, answers, last contact. Click a
student for their timeline (sections opened, mode changes, when changes made offline
actually arrived). It refreshes every 5 s.

**Network lab:** with `NETWORK_LAB=1` (and a `LAB_TOKEN`) in `apps/web/.env.local`, the
dashboard gets scenario buttons that degrade the Toxiproxy link in front of the app.
For a demo, open the dashboard on **:3000** (direct) and the student on **:8080**
(through Toxiproxy), so the dashboard isn't slowed by the toxics it adds. Never enable
the lab in production.

**Scenarios from the terminal** (the same list):

```bash
bun run scenario            # list: baseline, tunnel, outage, flaky, narrow, server-slow
bun run scenario tunnel     # play one (Ctrl+C stops and restores the network)
bun run scenario reset      # no toxics, link up, server delay 0
```

**Proof suite:** every scenario on a real headless Chrome through its own Toxiproxy
lane (:8081 → `next start` on :3001; the dev setup isn't touched) while a scripted
student keeps answering, then checks that every answer reached the server, the
submitted answer sheet's hash matches, nothing was duplicated or skipped, the deadline
never moved, and what each scenario should show. Needs Toxiproxy running and Chrome.

```bash
bun run build && bun run e2e          # all scenarios (~10 min) → tests/e2e/out/report.md
bun run e2e outage narrow             # just some
```
