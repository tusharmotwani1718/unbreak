-- Step 8: prefetching the next section's key.
--
-- When an outage is predicted (or the student is near the end of a section),
-- the device fetches the NEXT section's key ahead of time, so the student can
-- open it even if the network is gone by then. That's safe because sections
-- are student-paced: they could open the next one with a click anyway. The
-- rule that matters is kept: one section ahead, never two.
--
-- A prefetch does NOT count as reaching the section. When the student really
-- opens it, the device puts an 'open_section' event in its outbox (works
-- offline) and furthest_section moves when that syncs. So prefetches can't be
-- chained to walk ahead: section N+2's key needs section N+1's open event first.

-- What happened when, for the examiner dashboard (step 10):
--   key_prefetch  key sent ahead of time
--   key_open      key sent because the student opened the section (online)
--   open          the student opened a section with a prefetched key (from the outbox;
--                 device_at = the device's clock when it happened, informative only)
create table public.section_log (
  id          bigint generated always as identity primary key,
  attempt_id  uuid not null references public.attempts (id) on delete cascade,
  position    integer not null,
  kind        text not null check (kind in ('key_prefetch', 'key_open', 'open')),
  at          timestamptz not null default now(),
  device_at   timestamptz
);
create index section_log_attempt_idx on public.section_log (attempt_id, at);
alter table public.section_log enable row level security;
grant all on public.section_log to service_role;

-- Release a section's key. p_reason: 'open' (the student is opening it now:
-- furthest_section moves) or 'prefetch' (ahead of time: nothing moves).
-- Either way only up to one section past the furthest reached.
create function public.release_key(p_attempt_id uuid, p_student_id uuid, p_position integer, p_reason text)
returns integer
language plpgsql
as $$
declare
  v_attempt public.attempts;
  v_count   integer;
begin
  if p_reason not in ('open', 'prefetch') then
    raise exception 'INVALID_REASON';
  end if;
  v_attempt := public.lock_open_attempt(p_attempt_id, p_student_id);

  select count(*) into v_count from public.sections where exam_id = v_attempt.exam_id;
  if p_position < 1 or p_position > v_count then
    raise exception 'INVALID_SECTION';
  end if;
  if p_position > v_attempt.furthest_section + 1 then
    raise exception 'SECTION_LOCKED';
  end if;

  if p_reason = 'open' and p_position > v_attempt.furthest_section then
    update public.attempts set furthest_section = p_position where id = p_attempt_id;
    v_attempt.furthest_section := p_position;
  end if;

  insert into public.section_log (attempt_id, position, kind)
  values (p_attempt_id, p_position, case when p_reason = 'open' then 'key_open' else 'key_prefetch' end);
  return v_attempt.furthest_section;
end;
$$;

-- reach_section is replaced by release_key.
drop function public.reach_section(uuid, uuid, integer);

-- sync_events, now also applying 'open_section' events: { seq, type, position, openedAt }.
create or replace function public.sync_events(
  p_attempt_id uuid,
  p_student_id uuid,
  p_client_id  uuid,
  p_events     jsonb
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
      exit when v_type = 'submit';  -- nothing after a submit counts
    end loop;

    update public.attempts
       set confirmed_up_to = v_attempt.confirmed_up_to
     where id = p_attempt_id;
  end if;

  return jsonb_build_object(
    'confirmedUpTo', v_attempt.confirmed_up_to,
    'status', v_attempt.status,
    'serverNow', now()
  );
end;
$$;

revoke execute on function public.release_key(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.release_key(uuid, uuid, integer, text)  to service_role;
