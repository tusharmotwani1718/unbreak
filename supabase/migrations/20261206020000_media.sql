-- Step 9: question images.
--
-- One optional image per question, stored in two sizes made at upload: low
-- (small, downloaded in the lobby for every section) and high (sharp, fetched
-- during the exam only when the network can afford it).
--
-- Both files are encrypted once, at upload, with the image's own random key
-- (AES-256-GCM). That key travels inside the section box, which is encrypted
-- per student; so an image can only be opened after its section's key is
-- released, exactly like the question text. Every student downloads the same
-- encrypted file: nothing is re-encrypted at exam time.
--
-- Replacing an image creates a new row (new id, new files), so a media id
-- always means the same bytes.

-- Private bucket: only the server (service role) reads or writes it.
insert into storage.buckets (id, name, public, file_size_limit)
values ('exam-media', 'exam-media', false, 5242880)
on conflict (id) do nothing;

create table public.media (
  id          uuid primary key default gen_random_uuid(),
  question_id uuid not null unique references public.questions (id) on delete cascade,
  width       integer not null check (width > 0),
  height      integer not null check (height > 0),
  -- Encrypted file sizes (what the device downloads).
  low_bytes   integer not null check (low_bytes > 0),
  high_bytes  integer not null check (high_bytes > 0),
  -- Image description for screen readers.
  alt         text not null default '',
  -- The image's AES-256 key, base64. Never sent on its own: only inside a section box.
  key         text not null,
  created_at  timestamptz not null default now()
);
alter table public.media enable row level security;
grant all on public.media to service_role;
