-- Nightly tidy-up of save history (app_state_history), agreed with Cindy on 2026-12-16.
-- Keeps every save from the last 14 days, and the last save of each day (Nairobi time)
-- before that. Weeks, updates and everything on screen live in app_state and are never touched.
-- A full copy of all history before 2026-12-03 (Nairobi) is in the private storage
-- bucket "history-archive" (checked: 3,722 rows, ids match).

create or replace function public.trim_app_state_history()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  removed integer;
begin
  with ranked as (
    select id,
           row_number() over (
             partition by (created_at at time zone 'Africa/Nairobi')::date
             order by created_at desc, id desc
           ) as rn
    from public.app_state_history
    where created_at < now() - interval '14 days'
  )
  delete from public.app_state_history h
  using ranked r
  where h.id = r.id and r.rn > 1;
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke execute on function public.trim_app_state_history() from public, anon, authenticated;

-- Every night at midnight Nairobi (21:00 UTC).
select cron.unschedule('mmm-history-tidy') where exists (select 1 from cron.job where jobname = 'mmm-history-tidy');
select cron.schedule('mmm-history-tidy', '0 21 * * *', $$select public.trim_app_state_history()$$);

-- One-off: give the freed space back to the database after the first tidy-up.
-- (Unscheduled again once it has run.)
select cron.unschedule('mmm-history-shrink-once') where exists (select 1 from cron.job where jobname = 'mmm-history-shrink-once');
select cron.schedule('mmm-history-shrink-once', '20 21 16 12 *', $$vacuum full public.app_state_history$$);
