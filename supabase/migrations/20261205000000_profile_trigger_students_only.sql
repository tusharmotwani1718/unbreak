-- The signup trigger used to grant admin when app_metadata.role = 'admin', but
-- Supabase Auth inserts the user row first and applies custom app_metadata in a
-- later UPDATE, so the trigger never saw the role. Make it honest: every new
-- auth user gets a student profile. Admins are promoted server-side by updating
-- profiles.role with the service-role client (see scripts/seed.ts).
create or replace function public.handle_new_user()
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
    'student'::public.user_role
  );
  return new;
end;
$$;
