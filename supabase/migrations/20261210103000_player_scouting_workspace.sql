create table public.player_scouting_workspaces (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  players jsonb not null default '[]'::jsonb check (jsonb_typeof(players) = 'array'),
  revision integer not null default 1 check (revision > 0)
);

alter table public.player_scouting_workspaces enable row level security;
revoke all on public.player_scouting_workspaces from anon, authenticated;
grant select, insert, update on public.player_scouting_workspaces to authenticated;

create policy "Owners read their scouting workspace"
on public.player_scouting_workspaces for select to authenticated
using ((select auth.uid()) = owner_id);

create policy "Owners create their scouting workspace"
on public.player_scouting_workspaces for insert to authenticated
with check ((select auth.uid()) = owner_id);

create policy "Owners update their scouting workspace"
on public.player_scouting_workspaces for update to authenticated
using ((select auth.uid()) = owner_id)
with check ((select auth.uid()) = owner_id);
