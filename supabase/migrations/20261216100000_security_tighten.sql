-- MMM security tighten-up (2026-12-16).
-- Staff keep editing exactly as today. Only admin jobs become admin-only on the
-- server too, so nobody can do them by going around the app.
-- No staff save is ever refused for these rules: the server quietly keeps the
-- admin-only parts as they were and saves everything else.

-- 1. Record who really saved (from the sign-in, so it cannot be faked).
alter table public.app_state add column if not exists saved_by_email text;
alter table public.app_state_history add column if not exists saved_by_email text
  default lower(auth.jwt() ->> 'email');

-- 2. Guard on the shared workspace.
--    For signed-in staff who are not admins, it keeps as they were:
--      - the department list (settings)
--      - which weeks are in the Bin (a week's "deleted" mark)
--      - weeks already in the Bin (they cannot be deleted for good)
--    and refuses a save bigger than 5 MB (the workspace is about 0.25 MB).
--    Admins, the server's own jobs and the SQL editor are not limited.
create or replace function public.guard_app_state()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  old_meetings jsonb := coalesce(old.state -> 'meetings', '[]'::jsonb);
  new_meetings jsonb := coalesce(new.state -> 'meetings', '[]'::jsonb);
  kept jsonb;
  restored jsonb;
begin
  new.saved_by_email := lower(coalesce(auth.jwt() ->> 'email', new.saved_by_email));

  if coalesce(auth.role(), '') <> 'authenticated' or public.is_admin() then
    return new;
  end if;

  if octet_length(new.state::text) > 5 * 1024 * 1024 then
    raise exception 'Blocked: this save is too large. Reload the app and try again.'
      using errcode = 'P0001';
  end if;

  -- Department list: admins only.
  if old.state ? 'settings' then
    new.state := jsonb_set(new.state, '{settings}', old.state -> 'settings');
  end if;

  -- Bin / restore: admins only. Keep each existing week's Bin mark as it was.
  select coalesce(jsonb_agg(
           case when o.m is null then n.m
                else jsonb_set(n.m, '{deleted}', coalesce(o.m -> 'deleted', 'false'::jsonb))
           end order by n.ord), '[]'::jsonb)
    into kept
    from jsonb_array_elements(new_meetings) with ordinality as n(m, ord)
    left join lateral (
      select x from jsonb_array_elements(old_meetings) x
       where x ->> 'id' = n.m ->> 'id' limit 1
    ) as o(m) on true;

  -- Delete for good: admins only. Put back any week that was dropped.
  select coalesce(jsonb_agg(o), '[]'::jsonb)
    into restored
    from jsonb_array_elements(old_meetings) o
   where not exists (
     select 1 from jsonb_array_elements(new_meetings) n where n ->> 'id' = o ->> 'id'
   );

  new.state := jsonb_set(new.state, '{meetings}', kept || restored);
  return new;
end;
$$;

revoke all on function public.guard_app_state() from public, anon, authenticated;

drop trigger if exists guard_app_state_trigger on public.app_state;
-- Runs before protect_meetings_trigger (triggers run in name order).
create trigger guard_app_state_trigger
  before update on public.app_state
  for each row execute function public.guard_app_state();

-- 3. Only admins can add a new workspace row (the app never does; there is one row, id 1).
drop policy if exists "Org members can write app_state" on public.app_state;
create policy "Admins can add app_state" on public.app_state
  for insert to authenticated
  with check (public.is_admin());

-- 4. Save history: staff still add a copy on every save, but only signed as
--    themselves and no bigger than 5 MB, so nobody can flood the database.
drop policy if exists "Org members can write app_state_history" on public.app_state_history;
create policy "Org members can write app_state_history" on public.app_state_history
  for insert to authenticated
  with check (
    (auth.jwt() ->> 'email') ilike '%@chezachezadance.org'
    and lower(coalesce(saved_by_email, '')) = lower(auth.jwt() ->> 'email')
    and octet_length(state::text) <= 5 * 1024 * 1024
  );

-- 5. Supabase security check: this sign-up helper should not be callable from the web.
--    (It still runs automatically when a new person signs up.)
revoke execute on function public.handle_new_user_profile() from public, anon, authenticated;
