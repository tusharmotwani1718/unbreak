-- Core schema for Unbreak.
--
-- Access model: the browser never talks to Supabase directly. Every request goes
-- through our Next.js server (which sits behind Toxiproxy), and the server checks
-- who the user is before it reads or writes. So RLS is switched ON for every table
-- with NO policies: the anon/authenticated roles can't touch anything, and only
-- the server's service-role client can. Authorization lives in the server code.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Profiles (one per auth user, carries the role)
-- ---------------------------------------------------------------------------
create type public.user_role as enum ('admin', 'student');

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '',
  role        public.user_role not null default 'student',
  created_at  timestamptz not null default now()
);

-- Every new auth user gets a profile. Self sign-ups are always students; admins
-- are created by the seed script with app_metadata.role = 'admin' (app_metadata
-- can only be set server-side, so a user can't sign themselves up as admin).
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case when new.raw_app_meta_data ->> 'role' = 'admin'
         then 'admin'::public.user_role
         else 'student'::public.user_role end
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Exam content: exam -> sections -> questions (single-choice MCQ)
-- ---------------------------------------------------------------------------
create table public.exams (
  id                uuid primary key default gen_random_uuid(),
  title             text not null,
  description       text not null default '',
  duration_seconds  integer not null check (duration_seconds > 0),
  published         boolean not null default false,
  created_by        uuid references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now()
);

create table public.sections (
  id          uuid primary key default gen_random_uuid(),
  exam_id     uuid not null references public.exams (id) on delete cascade,
  title       text not null,
  position    integer not null,
  created_at  timestamptz not null default now(),
  unique (exam_id, position)
);

-- options: [{ "id": "a", "text": "..." }, ...]. No correct answer is stored:
-- there's no scoring, and it means an answer key can never end up in the bundle.
create table public.questions (
  id          uuid primary key default gen_random_uuid(),
  section_id  uuid not null references public.sections (id) on delete cascade,
  position    integer not null,
  prompt      text not null,
  options     jsonb not null check (jsonb_typeof(options) = 'array'),
  created_at  timestamptz not null default now(),
  unique (section_id, position)
);

create index sections_exam_id_idx on public.sections (exam_id);
create index questions_section_id_idx on public.questions (section_id);

-- ---------------------------------------------------------------------------
-- Attempts and answers
-- ---------------------------------------------------------------------------
create type public.attempt_status as enum ('in_progress', 'submitted', 'expired');

-- The server owns time: started_at and deadline_at are set by the server.
create table public.attempts (
  id            uuid primary key default gen_random_uuid(),
  exam_id       uuid not null references public.exams (id) on delete cascade,
  student_id    uuid not null references public.profiles (id) on delete cascade,
  status        public.attempt_status not null default 'in_progress',
  started_at    timestamptz not null default now(),
  deadline_at   timestamptz not null,
  submitted_at  timestamptz,
  created_at    timestamptz not null default now(),
  check (deadline_at > started_at)
);

-- A student may retake an exam, but can have only one attempt in progress at a time.
create unique index attempts_one_in_progress_idx
  on public.attempts (exam_id, student_id)
  where status = 'in_progress';
create index attempts_student_id_idx on public.attempts (student_id);

-- Latest answer per question. `seq` is the client's sequence number for the
-- event that produced this answer; the server applies an event only if its seq
-- is higher than the stored one (used from the local-first sync step onwards).
create table public.answers (
  attempt_id          uuid not null references public.attempts (id) on delete cascade,
  question_id         uuid not null references public.questions (id) on delete cascade,
  selected_option_id  text,
  seq                 bigint not null default 0,
  updated_at          timestamptz not null default now(),
  primary key (attempt_id, question_id)
);

-- ---------------------------------------------------------------------------
-- RLS: on everywhere, no policies (server-only access, see header)
-- ---------------------------------------------------------------------------
alter table public.profiles  enable row level security;
alter table public.exams     enable row level security;
alter table public.sections  enable row level security;
alter table public.questions enable row level security;
alter table public.attempts  enable row level security;
alter table public.answers   enable row level security;

-- ---------------------------------------------------------------------------
-- Grants: only the server's service_role gets table access. anon/authenticated
-- get nothing, so even a leaked publishable key can't read exam content.
-- ---------------------------------------------------------------------------
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
