-- WA Fishing app — cloud backup table. Paste into Supabase → SQL Editor → Run (once).
-- Each signed-in person can only read and write their own rows (Row Level Security).
create table if not exists public.user_data (
  user_id    uuid        not null references auth.users (id) on delete cascade,
  key        text        not null,
  value      jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table public.user_data enable row level security;

drop policy if exists "own rows: read"   on public.user_data;
drop policy if exists "own rows: insert" on public.user_data;
drop policy if exists "own rows: update" on public.user_data;
drop policy if exists "own rows: delete" on public.user_data;
create policy "own rows: read"   on public.user_data for select using (auth.uid() = user_id);
create policy "own rows: insert" on public.user_data for insert with check (auth.uid() = user_id);
create policy "own rows: update" on public.user_data for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own rows: delete" on public.user_data for delete using (auth.uid() = user_id);

-- New Supabase projects don't expose new tables to the API automatically: let signed-in people use this one
-- (Row Level Security above still limits each person to their own rows; logged-out visitors get nothing).
revoke all on public.user_data from anon;
grant select, insert, update, delete on public.user_data to authenticated;
