-- Step 3: local-first answers.
--
-- The device writes every change to IndexedDB first, as a numbered event
-- (#1, #2, #3, ...), and syncs pending events here in order, in batches.
--
-- The server keeps ONE number per attempt: confirmed_up_to, the highest event
-- it has applied with no gaps before it. That number is the whole idempotency
-- story: if a batch is sent again (its response got lost), every event in it
-- is now <= confirmed_up_to and is skipped. The reply always carries the
-- current confirmed_up_to, so the device learns what has landed.
--
-- Submitting is one more event (type 'submit'). Because events are applied in
-- order, the submit is only reached once every answer before it has landed.

alter table public.attempts
  add column confirmed_up_to bigint not null default 0 check (confirmed_up_to >= 0),
  -- The device that owns this attempt (first one to sync). Event numbers are
  -- per device, so two devices can't share an attempt; see claim_attempt.
  add column client_id uuid,
  -- Hash of the answer sheet the device sent with its submit event, and
  -- whether it matched the server's own copy at that moment.
  add column final_hash text,
  add column hash_matches boolean;

-- Offline grace: a student who went offline near the end syncs when they're
-- back. Their device seals the attempt at the deadline, so an honest device
-- has nothing newer to send; the window only decides how late it may arrive.
-- Was 30 seconds in step 2.
create or replace function public.attempt_grace_seconds()
returns integer
language sql
immutable
as $$ select 600 $$;

-- SHA-256 of the answer sheet: one "questionId:optionId" line per answered
-- question, sorted by question id (byte order, hence collate "C"), joined by
-- newlines. The device computes the same string (lib/local/hash.ts).
create function public.answer_sheet_hash(p_attempt_id uuid)
returns text
language sql
stable
as $$
  select encode(
           sha256(convert_to(coalesce(
             string_agg(question_id::text || ':' || selected_option_id, E'\n'
                        order by question_id::text collate "C"),
             ''), 'UTF8')),
           'hex')
    from public.answers
   where attempt_id = p_attempt_id
     and selected_option_id is not null;
$$;

-- Apply a batch of events. p_events: [{ seq, type, questionId?, optionId?, hash? }].
-- An empty batch is a handshake: it binds the device and reports the state.
-- Returns { confirmedUpTo, status, serverNow }.
create function public.sync_events(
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

-- Move an attempt to this device. Whatever the old device hadn't synced yet is
-- lost; its next sync gets WRONG_DEVICE. Returns the state to start from.
create function public.claim_attempt(p_attempt_id uuid, p_student_id uuid, p_client_id uuid)
returns jsonb
language plpgsql
as $$
declare
  v_attempt public.attempts;
begin
  update public.attempts
     set client_id = p_client_id
   where id = p_attempt_id and student_id = p_student_id
  returning * into v_attempt;
  if not found then
    raise exception 'ATTEMPT_NOT_FOUND';
  end if;
  return jsonb_build_object('confirmedUpTo', v_attempt.confirmed_up_to, 'status', v_attempt.status);
end;
$$;

-- The step 2 write paths are replaced by sync_events.
drop function public.save_answer(uuid, uuid, uuid, text);
drop function public.submit_attempt(uuid, uuid);

revoke execute on function public.answer_sheet_hash(uuid)              from public, anon, authenticated;
revoke execute on function public.sync_events(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.claim_attempt(uuid, uuid, uuid)      from public, anon, authenticated;
grant execute on function public.answer_sheet_hash(uuid)               to service_role;
grant execute on function public.sync_events(uuid, uuid, uuid, jsonb)  to service_role;
grant execute on function public.claim_attempt(uuid, uuid, uuid)       to service_role;
