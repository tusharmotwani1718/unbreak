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
