-- Step 10: the examiner's view.
--
-- The device adds a small status report to every sync request: its network
-- mode, how many changes are still waiting on it, the mode changes it went
-- through (queued while offline), and when the events in the batch were
-- made. An idle device sends an empty sync every 30 s, so "last seen" stays
-- fresh. All informative: nothing the server decides depends on it.

alter table public.attempts
  add column last_seen_at      timestamptz,
  add column device_mode       text check (device_mode in ('normal', 'cautious', 'constrained', 'offline', 'recovery')),
  add column device_mode_since timestamptz,
  add column device_pending    integer;

-- Mode changes as the device saw them (device_at: the device's estimate of
-- the server clock). Resent reports are deduplicated by the unique key.
create table public.mode_log (
  id          bigint generated always as identity primary key,
  attempt_id  uuid not null references public.attempts (id) on delete cascade,
  mode        text not null check (mode in ('normal', 'cautious', 'constrained', 'offline', 'recovery')),
  previous    text,
  reason      text,
  device_at   timestamptz not null,
  received_at timestamptz not null default now(),
  unique (attempt_id, device_at, mode)
);
alter table public.mode_log enable row level security;
grant all on public.mode_log to service_role;

-- One row per sync request that delivered events: which ones, when the device
-- made them, and when they arrived (at). "Answered offline 14:02-14:05,
-- arrived 14:05:03" comes from here.
create table public.sync_log (
  id         bigint generated always as identity primary key,
  attempt_id uuid not null references public.attempts (id) on delete cascade,
  first_seq  bigint not null,
  last_seq   bigint not null,
  events     integer not null,
  made_from  timestamptz,
  made_to    timestamptz,
  mode       text,
  at         timestamptz not null default now()
);
create index sync_log_attempt_idx on public.sync_log (attempt_id, at);
alter table public.sync_log enable row level security;
grant all on public.sync_log to service_role;

-- sync_events gains the status report (a new parameter: replace the function).
drop function public.sync_events(uuid, uuid, uuid, jsonb);

create function public.sync_events(
  p_attempt_id uuid,
  p_student_id uuid,
  p_client_id  uuid,
  p_events     jsonb,
  p_status     jsonb default null
)
returns jsonb
language plpgsql
as $$
declare
  v_attempt  public.attempts;
  v_event    jsonb;
  v_seq      bigint;
  v_type     text;
  v_question uuid;
  v_option   text;
  v_options  jsonb;
  v_position integer;
  v_count    integer;
  v_applied  integer := 0;
  v_first    bigint;
  v_change   jsonb;
begin
  select * into v_attempt
    from public.attempts
   where id = p_attempt_id and student_id = p_student_id
   for update;
  if not found then
    raise exception 'ATTEMPT_NOT_FOUND';
  end if;

  if v_attempt.client_id is null then
    update public.attempts set client_id = p_client_id where id = p_attempt_id;
  elsif v_attempt.client_id <> p_client_id then
    raise exception 'WRONG_DEVICE';
  end if;

  if v_attempt.status = 'in_progress'
     and now() > v_attempt.deadline_at + make_interval(secs => public.attempt_grace_seconds()) then
    update public.attempts set status = 'expired' where id = p_attempt_id;
    v_attempt.status := 'expired';
  end if;

  -- A closed attempt applies nothing, but still answers: a resent submit
  -- (lost reply) gets status 'submitted' back instead of an error.
  if v_attempt.status = 'in_progress' then
    for v_event in
      select value from jsonb_array_elements(p_events) order by (value ->> 'seq')::bigint
    loop
      v_seq := (v_event ->> 'seq')::bigint;
      continue when v_seq <= v_attempt.confirmed_up_to;  -- already applied
      if v_seq <> v_attempt.confirmed_up_to + 1 then
        raise exception 'SEQ_GAP';
      end if;

      v_type := v_event ->> 'type';
      if v_type = 'answer' then
        v_question := (v_event ->> 'questionId')::uuid;
        v_option   := v_event ->> 'optionId';

        select q.options into v_options
          from public.questions q
          join public.sections s on s.id = q.section_id
         where q.id = v_question and s.exam_id = v_attempt.exam_id;
        if not found then
          raise exception 'QUESTION_NOT_IN_EXAM';
        end if;
        if v_option is not null
           and not exists (select 1 from jsonb_array_elements(v_options) o where o ->> 'id' = v_option) then
          raise exception 'INVALID_OPTION';
        end if;

        insert into public.answers (attempt_id, question_id, selected_option_id, seq, updated_at)
        values (p_attempt_id, v_question, v_option, v_seq, now())
        on conflict (attempt_id, question_id)
        do update set selected_option_id = excluded.selected_option_id,
                      seq = excluded.seq,
                      updated_at = now();

      elsif v_type = 'open_section' then
        -- The student opened a section with a prefetched key (possibly offline).
        v_position := (v_event ->> 'position')::integer;
        select count(*) into v_count from public.sections where exam_id = v_attempt.exam_id;
        if v_position < 1 or v_position > v_count or v_position > v_attempt.furthest_section + 1 then
          raise exception 'INVALID_EVENT';
        end if;
        if v_position > v_attempt.furthest_section then
          update public.attempts set furthest_section = v_position where id = p_attempt_id;
          v_attempt.furthest_section := v_position;
        end if;
        insert into public.section_log (attempt_id, position, kind, device_at)
        values (p_attempt_id, v_position, 'open', (v_event ->> 'openedAt')::timestamptz);

      elsif v_type = 'submit' then
        update public.attempts
           set status = 'submitted',
               submitted_at = now(),
               final_hash = v_event ->> 'hash',
               hash_matches = (v_event ->> 'hash') = public.answer_sheet_hash(p_attempt_id)
         where id = p_attempt_id;
        v_attempt.status := 'submitted';

      else
        raise exception 'INVALID_EVENT';
      end if;

      v_attempt.confirmed_up_to := v_seq;
      v_applied := v_applied + 1;
      v_first := coalesce(v_first, v_seq);
      exit when v_type = 'submit';  -- nothing after a submit counts
    end loop;

    update public.attempts
       set confirmed_up_to = v_attempt.confirmed_up_to
     where id = p_attempt_id;

    -- Step 10: what this request delivered, and when the device made it.
    if v_applied > 0 then
      insert into public.sync_log (attempt_id, first_seq, last_seq, events, made_from, made_to, mode)
      values (p_attempt_id, v_first, v_attempt.confirmed_up_to, v_applied,
              (p_status -> 'made' ->> 'from')::timestamptz, (p_status -> 'made' ->> 'to')::timestamptz,
              p_status ->> 'mode');
    end if;
  end if;

  -- Step 10: the device's status report (informative only: nothing above depends on it).
  update public.attempts
     set last_seen_at = now(),
         device_mode = coalesce(p_status ->> 'mode', device_mode),
         device_pending = coalesce((p_status ->> 'pending')::integer, device_pending)
   where id = p_attempt_id;
  for v_change in select value from jsonb_array_elements(coalesce(p_status -> 'modes', '[]'::jsonb))
  loop
    insert into public.mode_log (attempt_id, mode, previous, reason, device_at)
    values (p_attempt_id, v_change ->> 'mode', v_change ->> 'from', left(v_change ->> 'reason', 200),
            (v_change ->> 'at')::timestamptz)
    on conflict (attempt_id, device_at, mode) do nothing;
  end loop;
  update public.attempts a
     set device_mode_since = l.device_at
    from (select device_at from public.mode_log where attempt_id = p_attempt_id order by device_at desc limit 1) l
   where a.id = p_attempt_id and jsonb_array_length(coalesce(p_status -> 'modes', '[]'::jsonb)) > 0;

  return jsonb_build_object(
    'confirmedUpTo', v_attempt.confirmed_up_to,
    'status', v_attempt.status,
    'serverNow', now()
  );
end;
$$;

revoke execute on function public.sync_events(uuid, uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.sync_events(uuid, uuid, uuid, jsonb, jsonb)  to service_role;
