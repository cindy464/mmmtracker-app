-- MMM bug catcher: problems people hit + a health check every 15 minutes.
-- New tables only. Nothing here reads or changes app_state data.

-- 1. Problems the app hit on someone's phone or computer (one row each time).
create table if not exists public.app_errors (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  user_email   text not null default lower(auth.jwt() ->> 'email'),
  kind         text not null default 'error',   -- 'crash' | 'error' | 'save' | 'sync' | 'test'
  fingerprint  text not null,                   -- same problem = same fingerprint
  message      text not null,
  detail       text,                            -- technical trace, for whoever fixes it
  area         text,                            -- which part of MMM was open
  user_agent   text,
  app_version  text
);
create index if not exists app_errors_recent_idx on public.app_errors (created_at desc);
create index if not exists app_errors_fp_idx on public.app_errors (fingerprint, created_at desc);

alter table public.app_errors enable row level security;
-- Staff report problems only in their own name. Short fields so nobody can flood it.
create policy "Staff report problems" on public.app_errors
  for insert to authenticated
  with check (
    (auth.jwt() ->> 'email') ilike '%@chezachezadance.org'
    and lower(user_email) = lower(auth.jwt() ->> 'email')
    and length(message) <= 500 and coalesce(length(detail), 0) <= 4000
  );
-- Only admins see the list.
create policy "Admins see problems" on public.app_errors
  for select to authenticated using (public.is_admin());

-- 2. One row per kind of problem: when it started, and whether admins were told
--    or marked it fixed. Written by the health check; admins can mark fixed.
create table if not exists public.app_error_kinds (
  fingerprint  text primary key,
  kind         text not null,
  message      text not null,
  first_seen   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  alerted_at   timestamptz,
  fixed_at     timestamptz
);
alter table public.app_error_kinds enable row level security;
create policy "Admins see problem kinds" on public.app_error_kinds
  for select to authenticated using (public.is_admin());
create policy "Admins mark problems fixed" on public.app_error_kinds
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- 3. The latest result of each health check (website, sign-in, saving, ...).
create table if not exists public.app_health (
  check_name   text primary key,
  label        text not null,
  status       text not null,                   -- 'ok' | 'warn' | 'down'
  detail       text not null default '',
  fail_count   int  not null default 0,          -- failed checks in a row
  checked_at   timestamptz not null default now(),
  since        timestamptz not null default now(), -- when this status started
  alerted      boolean not null default false
);
alter table public.app_health enable row level security;
create policy "Admins see health" on public.app_health
  for select to authenticated using (public.is_admin());

-- 4. Numbers only the server can read: database and file storage size,
--    and how the Monday summary timer last ran.
create or replace function public.mmm_health_numbers()
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'db_mb',      pg_database_size(current_database()) / 1048576,
    'files_mb',   coalesce((select sum((metadata->>'size')::bigint) from storage.objects), 0) / 1048576,
    'cron_last',  (select json_build_object('status', d.status, 'at', d.start_time, 'msg', left(d.return_message, 200))
                     from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                    where j.jobname = 'mmm-monday-brief' order by d.start_time desc limit 1)
  );
$$;
revoke all on function public.mmm_health_numbers() from public, anon, authenticated;
grant execute on function public.mmm_health_numbers() to service_role;

-- 5. A private key the timer uses to call the health-check function.
insert into public.app_secrets (name, value)
values ('HEALTH_CRON_KEY', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;

-- 6. Every 15 minutes.
select cron.schedule(
  'mmm-health-check',
  '*/15 * * * *',
  $$
  select net.http_post(
    url     := 'https://mtadbfenjfrdajibcejc.supabase.co/functions/v1/health-check',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-health-key', (select value from public.app_secrets where name = 'HEALTH_CRON_KEY')),
    body    := '{"action":"check"}'::jsonb
  );
  $$
);
