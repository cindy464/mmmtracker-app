-- MMM alerts: in-app bell + phone push.
-- Two NEW tables beside app_state. Nothing here reads or changes app_state.

-- 1. Alerts (one row per person per ping)
create table if not exists public.notifications (
  id              uuid primary key default gen_random_uuid(),
  recipient_email text not null,
  sender_email    text not null default lower(auth.jwt() ->> 'email'),
  kind            text not null default 'ping',      -- 'mention' | 'action' | 'ping'
  title           text not null,
  body            text,
  world           text,                              -- which area to open, e.g. 'chat'
  created_at      timestamptz not null default now(),
  read_at         timestamptz
);
create index if not exists notifications_recipient_idx
  on public.notifications (lower(recipient_email), created_at desc);

alter table public.notifications enable row level security;

-- Staff can send an alert to another staff member, only in their own name.
create policy "Staff can send alerts" on public.notifications
  for insert to authenticated
  with check (
    (auth.jwt() ->> 'email') ilike '%@chezachezadance.org'
    and recipient_email ilike '%@chezachezadance.org'
    and lower(sender_email) = lower(auth.jwt() ->> 'email')
  );
-- Each person sees, marks read and clears only their own alerts.
create policy "Staff read own alerts" on public.notifications
  for select to authenticated
  using (lower(recipient_email) = lower(auth.jwt() ->> 'email'));
create policy "Staff mark own alerts read" on public.notifications
  for update to authenticated
  using (lower(recipient_email) = lower(auth.jwt() ->> 'email'))
  with check (lower(recipient_email) = lower(auth.jwt() ->> 'email'));
create policy "Staff clear own alerts" on public.notifications
  for delete to authenticated
  using (lower(recipient_email) = lower(auth.jwt() ->> 'email'));

-- Live bell updates.
alter publication supabase_realtime add table public.notifications;

-- 2. Phones and browsers that said "yes" to alerts
create table if not exists public.push_subscriptions (
  endpoint    text primary key,
  user_email  text not null default lower(auth.jwt() ->> 'email'),
  p256dh      text not null,
  auth        text not null,
  user_agent  text,
  created_at  timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (lower(user_email));

alter table public.push_subscriptions enable row level security;
create policy "Staff manage own devices" on public.push_subscriptions
  for all to authenticated
  using (lower(user_email) = lower(auth.jwt() ->> 'email'))
  with check (
    lower(user_email) = lower(auth.jwt() ->> 'email')
    and (auth.jwt() ->> 'email') ilike '%@chezachezadance.org'
  );

-- 3. Server-only settings (phone alert keys). RLS on with no policies:
-- only the server (service role) can read it, never the app.
create table if not exists public.app_secrets (
  name  text primary key,
  value text not null
);
alter table public.app_secrets enable row level security;
