-- Step 2: online exam attempts.
--
-- Everything time-sensitive (starting, saving an answer, submitting) runs inside
-- Postgres so there is exactly ONE clock that decides: the database's now().
-- Neither the student's device nor the Next.js server's clock is trusted for it.
--
-- All functions take the student id explicitly. They're only callable by the
-- service_role (our server), which has already verified who the user is.

-- How far a section the student has reached (1-based). Sections unlock as the
-- student moves forward and stay open after that. Later, key release for the
-- encrypted lobby keys off this.
alter table public.attempts
  add column furthest_section integer not null default 1 check (furthest_section >= 1);

-- Seconds after the deadline during which saves/submits are still accepted, to
-- absorb in-flight requests. (Offline grace is decided in a later step.)
create function public.attempt_grace_seconds()
returns integer
language sql
immutable
as $$ select 30 $$;

-- Flip a student's overdue in-progress attempts to 'expired'.
create function public.expire_due_attempts(p_student_id uuid)
returns void
language sql
as $$
  update public.attempts
     set status = 'expired'
   where student_id = p_student_id
     and status = 'in_progress'
     and now() > deadline_at + make_interval(secs => public.attempt_grace_seconds());
$$;

-- Start (or resume) an attempt. Returns the in-progress attempt for this
-- student and exam, creating it with a server-computed deadline if needed.
create function public.start_attempt(p_exam_id uuid, p_student_id uuid)
returns public.attempts
language plpgsql
as $$
declare
  v_exam    public.exams;
  v_attempt public.attempts;
begin
  perform public.expire_due_attempts(p_student_id);

  select * into v_attempt
    from public.attempts
   where exam_id = p_exam_id and student_id = p_student_id and status = 'in_progress';
  if found then
    return v_attempt;
  end if;

  select * into v_exam from public.exams where id = p_exam_id;
  if not found or not v_exam.published then
    raise exception 'EXAM_NOT_AVAILABLE';
  end if;

  insert into public.attempts (exam_id, student_id, started_at, deadline_at)
  values (p_exam_id, p_student_id, now(), now() + make_interval(secs => v_exam.duration_seconds))
  returning * into v_attempt;

  return v_attempt;
end;
$$;

-- Lock and validate an attempt that's about to be written to.
create function public.lock_open_attempt(p_attempt_id uuid, p_student_id uuid)
returns public.attempts
language plpgsql
as $$
declare
  v_attempt public.attempts;
begin
  select * into v_attempt
    from public.attempts
   where id = p_attempt_id and student_id = p_student_id
   for update;
  if not found then
    raise exception 'ATTEMPT_NOT_FOUND';
  end if;
  if v_attempt.status <> 'in_progress' then
    raise exception 'ATTEMPT_CLOSED';
  end if;
  if now() > v_attempt.deadline_at + make_interval(secs => public.attempt_grace_seconds()) then
    update public.attempts set status = 'expired' where id = p_attempt_id;
    raise exception 'ATTEMPT_CLOSED';
  end if;
  return v_attempt;
end;
$$;

-- Save (or clear, with p_option_id = null) the answer to one question.
create function public.save_answer(
  p_attempt_id uuid,
  p_student_id uuid,
  p_question_id uuid,
  p_option_id text
)
returns void
language plpgsql
as $$
declare
  v_attempt public.attempts;
  v_options jsonb;
begin
  v_attempt := public.lock_open_attempt(p_attempt_id, p_student_id);

  select q.options into v_options
    from public.questions q
    join public.sections s on s.id = q.section_id
   where q.id = p_question_id and s.exam_id = v_attempt.exam_id;
  if not found then
    raise exception 'QUESTION_NOT_IN_EXAM';
  end if;

  if p_option_id is not null
     and not exists (select 1 from jsonb_array_elements(v_options) o where o ->> 'id' = p_option_id) then
    raise exception 'INVALID_OPTION';
  end if;

  insert into public.answers (attempt_id, question_id, selected_option_id, updated_at)
  values (p_attempt_id, p_question_id, p_option_id, now())
  on conflict (attempt_id, question_id)
  do update set selected_option_id = excluded.selected_option_id, updated_at = now();
end;
$$;

-- Record that the student moved forward to a section (never moves backward).
create function public.reach_section(p_attempt_id uuid, p_student_id uuid, p_position integer)
returns integer
language plpgsql
as $$
declare
  v_attempt public.attempts;
  v_count   integer;
begin
  v_attempt := public.lock_open_attempt(p_attempt_id, p_student_id);

  select count(*) into v_count from public.sections where exam_id = v_attempt.exam_id;
  if p_position < 1 or p_position > v_count then
    raise exception 'INVALID_SECTION';
  end if;

  update public.attempts
     set furthest_section = greatest(furthest_section, p_position)
   where id = p_attempt_id
  returning furthest_section into v_count;
  return v_count;
end;
$$;

-- Submit the attempt.
create function public.submit_attempt(p_attempt_id uuid, p_student_id uuid)
returns public.attempts
language plpgsql
as $$
declare
  v_attempt public.attempts;
begin
  perform public.lock_open_attempt(p_attempt_id, p_student_id);

  update public.attempts
     set status = 'submitted', submitted_at = now()
   where id = p_attempt_id
  returning * into v_attempt;
  return v_attempt;
end;
$$;

-- The database clock, so the client timer is computed against the same clock
-- that enforces the deadline.
create function public.server_now()
returns timestamptz
language sql
stable
as $$ select now() $$;

-- Server-only: nobody but service_role may call these.
revoke execute on function public.server_now()                                   from public, anon, authenticated;
grant execute on function public.server_now()                                    to service_role;
revoke execute on function public.attempt_grace_seconds()                        from public, anon, authenticated;
revoke execute on function public.expire_due_attempts(uuid)                      from public, anon, authenticated;
revoke execute on function public.start_attempt(uuid, uuid)                      from public, anon, authenticated;
revoke execute on function public.lock_open_attempt(uuid, uuid)                  from public, anon, authenticated;
revoke execute on function public.save_answer(uuid, uuid, uuid, text)            from public, anon, authenticated;
revoke execute on function public.reach_section(uuid, uuid, integer)             from public, anon, authenticated;
revoke execute on function public.submit_attempt(uuid, uuid)                     from public, anon, authenticated;
grant execute on function public.attempt_grace_seconds()                         to service_role;
grant execute on function public.expire_due_attempts(uuid)                       to service_role;
grant execute on function public.start_attempt(uuid, uuid)                       to service_role;
grant execute on function public.lock_open_attempt(uuid, uuid)                   to service_role;
grant execute on function public.save_answer(uuid, uuid, uuid, text)             to service_role;
grant execute on function public.reach_section(uuid, uuid, integer)              to service_role;
grant execute on function public.submit_attempt(uuid, uuid)                      to service_role;

-- Atomic reordering helpers for the admin editor (swap positions within the
-- unique (parent, position) constraint).
create function public.move_section(p_section_id uuid, p_direction integer)
returns void
language plpgsql
as $$
declare
  v_me    public.sections;
  v_other public.sections;
begin
  select * into v_me from public.sections where id = p_section_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into v_other from public.sections
   where exam_id = v_me.exam_id
     and position = v_me.position + sign(p_direction)::int
   for update;
  if not found then return; end if;
  update public.sections set position = -1 where id = v_me.id;
  update public.sections set position = v_me.position where id = v_other.id;
  update public.sections set position = v_other.position where id = v_me.id;
end;
$$;

create function public.move_question(p_question_id uuid, p_direction integer)
returns void
language plpgsql
as $$
declare
  v_me    public.questions;
  v_other public.questions;
begin
  select * into v_me from public.questions where id = p_question_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into v_other from public.questions
   where section_id = v_me.section_id
     and position = v_me.position + sign(p_direction)::int
   for update;
  if not found then return; end if;
  update public.questions set position = -1 where id = v_me.id;
  update public.questions set position = v_me.position where id = v_other.id;
  update public.questions set position = v_other.position where id = v_me.id;
end;
$$;

-- After a delete, close the gap so positions stay 1..n (sections are numbered
-- by position, and furthest_section relies on that).
create function public.compact_positions(p_exam_id uuid)
returns void
language plpgsql
as $$
begin
  -- Two passes to dodge the unique constraint: shift out of the way, then renumber.
  update public.sections set position = position + 100000 where exam_id = p_exam_id;
  update public.sections s
     set position = r.rn
    from (select id, row_number() over (order by position) as rn
            from public.sections where exam_id = p_exam_id) r
   where s.id = r.id;

  update public.questions q set position = q.position + 100000
    from public.sections s
   where s.id = q.section_id and s.exam_id = p_exam_id;
  update public.questions q
     set position = r.rn
    from (select q2.id, row_number() over (partition by q2.section_id order by q2.position) as rn
            from public.questions q2
            join public.sections s2 on s2.id = q2.section_id
           where s2.exam_id = p_exam_id) r
   where q.id = r.id;
end;
$$;

revoke execute on function public.move_section(uuid, integer)  from public, anon, authenticated;
revoke execute on function public.move_question(uuid, integer) from public, anon, authenticated;
revoke execute on function public.compact_positions(uuid)      from public, anon, authenticated;
grant execute on function public.move_section(uuid, integer)   to service_role;
grant execute on function public.move_question(uuid, integer)  to service_role;
grant execute on function public.compact_positions(uuid)       to service_role;
