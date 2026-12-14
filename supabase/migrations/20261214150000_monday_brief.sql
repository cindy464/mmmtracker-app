-- Monday summary timer. Reads nothing and changes nothing in app_state.
-- 1) Turn on the scheduler and web-call extensions.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 2) A private key the timer uses to call the monday-brief function, and who
--    gets the summary (comma-separated staff emails). Server-only table.
insert into public.app_secrets (name, value)
values ('BRIEF_CRON_KEY', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;
-- insert into public.app_secrets (name, value) values ('BRIEF_RECIPIENTS', 'name@chezachezadance.org,other@chezachezadance.org')
--   on conflict (name) do update set value = excluded.value;

-- 3) Every Monday 04:00 UTC = 07:00 in Nairobi.
select cron.schedule(
  'mmm-monday-brief',
  '0 4 * * 1',
  $$
  select net.http_post(
    url     := 'https://mtadbfenjfrdajibcejc.supabase.co/functions/v1/monday-brief',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-brief-key', (select value from public.app_secrets where name = 'BRIEF_CRON_KEY')),
    body    := '{"action":"weekly"}'::jsonb
  );
  $$
);
