-- MMM photos and videos for presentations.
-- One NEW table + one private storage bucket. Nothing here reads or changes app_state.

-- 1. A list of the photos, videos and video links added to each department's weekly update
create table if not exists public.meeting_media (
  id            uuid primary key default gen_random_uuid(),
  meeting_id    text not null,                       -- the week log (Meeting.id in app_state)
  dept_id       text not null,                       -- the department (Dept.id)
  kind          text not null check (kind in ('photo', 'video', 'link')),
  storage_path  text,                                -- file in the mmm-media bucket (photo/video)
  url           text,                                -- YouTube / Google Drive / other link (kind = 'link')
  caption       text not null default '',
  file_size     bigint,
  uploaded_by   text not null default lower(auth.jwt() ->> 'email'),
  created_at    timestamptz not null default now(),
  constraint meeting_media_has_source check (storage_path is not null or url is not null)
);
create index if not exists meeting_media_meeting_idx on public.meeting_media (meeting_id, dept_id, created_at);

alter table public.meeting_media enable row level security;

-- Every staff member can see the week's media (they all sit in the same meeting).
create policy "Staff see media" on public.meeting_media
  for select to authenticated
  using ((auth.jwt() ->> 'email') ilike '%@chezachezadance.org');
-- Staff add media only in their own name.
create policy "Staff add media" on public.meeting_media
  for insert to authenticated
  with check (
    (auth.jwt() ->> 'email') ilike '%@chezachezadance.org'
    and lower(uploaded_by) = lower(auth.jwt() ->> 'email')
  );
-- Staff can change the caption of, or remove, what they added themselves.
create policy "Staff edit own media" on public.meeting_media
  for update to authenticated
  using (lower(uploaded_by) = lower(auth.jwt() ->> 'email'))
  with check (lower(uploaded_by) = lower(auth.jwt() ->> 'email'));
create policy "Staff remove own media" on public.meeting_media
  for delete to authenticated
  using (lower(uploaded_by) = lower(auth.jwt() ->> 'email'));

-- Live updates, so a photo added on a phone shows up on the meeting screen.
alter publication supabase_realtime add table public.meeting_media;

-- 2. Private file store (free plan: 50 MB per file, 1 GB in total)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('mmm-media', 'mmm-media', false, 52428800, array['image/*', 'video/*'])
on conflict (id) do nothing;

create policy "Staff view mmm media files" on storage.objects
  for select to authenticated
  using (bucket_id = 'mmm-media' and (auth.jwt() ->> 'email') ilike '%@chezachezadance.org');
create policy "Staff upload mmm media files" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'mmm-media' and (auth.jwt() ->> 'email') ilike '%@chezachezadance.org');
create policy "Staff delete own mmm media files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'mmm-media' and owner_id = (auth.uid())::text);
