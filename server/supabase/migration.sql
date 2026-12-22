-- Racing & Parking Simulator — optional Supabase mirror schema.
-- Run once in the Supabase SQL editor. SQLite on the game server remains the
-- source of truth; these tables only receive best-effort upserts.

-- =========================================================================
-- SECTION A — always required
-- =========================================================================

create table if not exists public.rps_players (
  id            text primary key,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now()
);

create table if not exists public.rps_progress (
  player_id   text        not null,
  level_id    int         not null check (level_id between 1 and 10),
  completed   bool        not null default false,
  best_score  int         not null default 0,
  best_time   real        null,
  stars       int         not null default 0 check (stars between 0 and 3),
  attempts    int         not null default 0,
  updated_at  timestamptz not null default now(),
  primary key (player_id, level_id)
);

create table if not exists public.rps_settings (
  player_id         text primary key,
  graphics_quality  text not null default 'high' check (graphics_quality in ('low', 'medium', 'high')),
  sound_enabled     bool not null default true,
  sound_volume      real not null default 0.6 check (sound_volume between 0 and 1),
  controls          jsonb not null default '{}'::jsonb,
  updated_at        timestamptz not null default now()
);

-- No foreign keys between the mirror tables on purpose: upserts are
-- fire-and-forget and may arrive out of order.
create index if not exists rps_progress_level_idx            on public.rps_progress (level_id);
create index if not exists rps_progress_player_completed_idx on public.rps_progress (player_id, completed);
create index if not exists rps_players_last_seen_idx         on public.rps_players (last_seen_at);

alter table public.rps_players  enable row level security;
alter table public.rps_progress enable row level security;
alter table public.rps_settings enable row level security;

-- With RLS enabled and no policies, only the service_role key (which bypasses
-- RLS) can read/write. If the server uses SUPABASE_SERVICE_ROLE_KEY you are done:
-- skip SECTION B entirely.

-- =========================================================================
-- SECTION B — ONLY needed if the server uses the anon key
--             (SUPABASE_ANON_KEY / NEXT_PUBLIC_SUPABASE_ANON_KEY)
-- =========================================================================
-- SECURITY TRADE-OFF: the anon key is public by design (it ships in browser
-- bundles). These policies let ANYONE holding that key read, insert and update
-- rows in these three tables (e.g. forge another player's progress). No delete
-- is granted. Prefer SUPABASE_SERVICE_ROLE_KEY on the server and skip this section.

drop policy if exists rps_players_anon_select  on public.rps_players;
drop policy if exists rps_players_anon_insert  on public.rps_players;
drop policy if exists rps_players_anon_update  on public.rps_players;
create policy rps_players_anon_select  on public.rps_players  for select to anon using (true);
create policy rps_players_anon_insert  on public.rps_players  for insert to anon with check (true);
create policy rps_players_anon_update  on public.rps_players  for update to anon using (true) with check (true);

drop policy if exists rps_progress_anon_select on public.rps_progress;
drop policy if exists rps_progress_anon_insert on public.rps_progress;
drop policy if exists rps_progress_anon_update on public.rps_progress;
create policy rps_progress_anon_select on public.rps_progress for select to anon using (true);
create policy rps_progress_anon_insert on public.rps_progress for insert to anon with check (true);
create policy rps_progress_anon_update on public.rps_progress for update to anon using (true) with check (true);

drop policy if exists rps_settings_anon_select on public.rps_settings;
drop policy if exists rps_settings_anon_insert on public.rps_settings;
drop policy if exists rps_settings_anon_update on public.rps_settings;
create policy rps_settings_anon_select on public.rps_settings for select to anon using (true);
create policy rps_settings_anon_insert on public.rps_settings for insert to anon with check (true);
create policy rps_settings_anon_update on public.rps_settings for update to anon using (true) with check (true);
