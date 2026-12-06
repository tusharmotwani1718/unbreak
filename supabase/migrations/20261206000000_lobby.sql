-- Step 7: scheduled exams, the lobby and key release.
--
-- An exam may now have a start time. Its lobby opens 15 minutes before: the
-- student's device downloads every section ENCRYPTED, and the server hands
-- out a section's key only when the student reaches it. (Encryption and key
-- derivation live in the Next.js server; the database only enforces timing
-- and order.) Exams without a start time work as before: start any time.

alter table public.exams add column starts_at timestamptz;

-- How long before starts_at the lobby opens.
create function public.lobby_lead_seconds()
returns integer
language sql
immutable
as $$ select 900 $$;

-- Start (or resume) an attempt.
--   On-demand exam (no starts_at): deadline = now + duration, as before.
--   Scheduled exam: not before starts_at, and one end time for everyone
--   (starts_at + duration), so a late student simply has less time.
create or replace function public.start_attempt(p_exam_id uuid, p_student_id uuid)
returns public.attempts
language plpgsql
as $$
declare
  v_exam     public.exams;
  v_attempt  public.attempts;
  v_deadline timestamptz;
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

  if v_exam.starts_at is null then
    v_deadline := now() + make_interval(secs => v_exam.duration_seconds);
  else
    if now() < v_exam.starts_at then
      raise exception 'EXAM_NOT_STARTED';
    end if;
    v_deadline := v_exam.starts_at + make_interval(secs => v_exam.duration_seconds);
    if now() >= v_deadline then
      raise exception 'EXAM_ENDED';
    end if;
  end if;

  insert into public.attempts (exam_id, student_id, started_at, deadline_at)
  values (p_exam_id, p_student_id, now(), v_deadline)
  returning * into v_attempt;

  return v_attempt;
end;
$$;

-- Reach a section (the key release step). Only the next section: you can't
-- jump ahead to section 4 from section 1. Asking again for a section already
-- reached is fine (a reload, a second device) and changes nothing.
create or replace function public.reach_section(p_attempt_id uuid, p_student_id uuid, p_position integer)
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
  if p_position > v_attempt.furthest_section + 1 then
    raise exception 'SECTION_LOCKED';
  end if;

  update public.attempts
     set furthest_section = greatest(furthest_section, p_position)
   where id = p_attempt_id
  returning furthest_section into v_count;
  return v_count;
end;
$$;

revoke execute on function public.lobby_lead_seconds() from public, anon, authenticated;
grant execute on function public.lobby_lead_seconds()  to service_role;
