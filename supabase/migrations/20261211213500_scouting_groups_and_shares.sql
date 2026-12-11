alter table public.player_scouting_workspaces
  add column groups jsonb not null default '[]'::jsonb check (jsonb_typeof(groups) = 'array');

create schema if not exists scouting_private;
grant usage on schema scouting_private to authenticated;

create table public.scouting_player_shares (
  owner_id uuid not null references public.player_scouting_workspaces(owner_id) on delete cascade,
  player_id text not null,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  recipient_email text not null,
  primary key (owner_id, player_id, recipient_id),
  check (owner_id <> recipient_id)
);
create index scouting_player_shares_recipient_idx on public.scouting_player_shares(recipient_id);
alter table public.scouting_player_shares enable row level security;
revoke all on public.scouting_player_shares from public, anon, authenticated;
grant select, delete on public.scouting_player_shares to authenticated;
create policy "Owners list scouting shares" on public.scouting_player_shares
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "Owners revoke scouting shares" on public.scouting_player_shares
  for delete to authenticated using (owner_id = (select auth.uid()));

create function scouting_private.share_player(p_player_id text, p_email text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  sender uuid := auth.uid();
  recipient uuid;
begin
  if sender is null or not exists (
    select 1 from public.player_scouting_workspaces w
    cross join lateral pg_catalog.jsonb_array_elements(w.players) p
    where w.owner_id = sender and p->>'id' = p_player_id
  ) then
    return false;
  end if;
  select u.id into recipient from auth.users u
    where lower(u.email) = lower(trim(p_email))
      and u.email_confirmed_at is not null and u.id <> sender
      and u.deleted_at is null and not u.is_sso_user;
  if recipient is null then return false; end if;
  insert into public.scouting_player_shares (owner_id, player_id, recipient_id, recipient_email)
    values (sender, p_player_id, recipient, lower(trim(p_email)))
    on conflict (owner_id, player_id, recipient_id) do update set recipient_email = excluded.recipient_email;
  return true;
end;
$$;

create function scouting_private.received_players()
returns table (sender_id uuid, player jsonb)
language sql stable security definer set search_path = '' as $$
  select s.owner_id, p
  from public.scouting_player_shares s
  join public.player_scouting_workspaces w on w.owner_id = s.owner_id
  cross join lateral pg_catalog.jsonb_array_elements(w.players) p
  where s.recipient_id = (select auth.uid()) and p->>'id' = s.player_id;
$$;

create function public.share_scouting_player(p_player_id text, p_email text)
returns boolean language sql set search_path = '' as $$
  select scouting_private.share_player(p_player_id, p_email);
$$;

create function public.received_scouting_players()
returns table (sender_id uuid, player jsonb)
language sql stable set search_path = '' as $$
  select * from scouting_private.received_players();
$$;

revoke all on function scouting_private.share_player(text,text), scouting_private.received_players(),
  public.share_scouting_player(text,text), public.received_scouting_players() from public, anon, authenticated;
grant execute on function scouting_private.share_player(text,text), scouting_private.received_players(),
  public.share_scouting_player(text,text), public.received_scouting_players() to authenticated;
