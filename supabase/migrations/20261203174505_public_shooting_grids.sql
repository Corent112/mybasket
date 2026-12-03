alter table public.personal_shooting_grids
  add column is_published boolean not null default false,
  add column specialty text check (specialty in ('interieur', 'exterieur'));

alter table public.shooting_grids
  add column public_source_id uuid,
  add column specialty text check (specialty in ('interieur', 'exterieur'));

create unique index shooting_grids_one_public_copy
  on public.shooting_grids(team_id, public_source_id) where public_source_id is not null;

create policy "read published shooting grids" on public.personal_shooting_grids
  for select to authenticated using (is_published);

create policy "read published shooting grid spots" on public.personal_shooting_grid_rows
  for select to authenticated using (
    exists (select 1 from public.personal_shooting_grids g where g.id = grid_id and g.is_published)
  );

create function public.add_public_shooting_grid(p_grid_id uuid, p_team_id uuid)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  source public.personal_shooting_grids%rowtype;
  copy_id uuid;
begin
  if auth.uid() is null or not exists (
    select 1 from public.teams t where t.id = p_team_id and t.user_id = auth.uid()
  ) then
    raise exception 'Équipe non accessible.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_grid_id::text || ':' || p_team_id::text, 0));
  select id into copy_id from public.shooting_grids where team_id = p_team_id and public_source_id = p_grid_id;
  if found then return copy_id; end if;

  select * into source from public.personal_shooting_grids where id = p_grid_id and is_published;
  if not found then raise exception 'Cette grille publique est indisponible.'; end if;
  if not exists (select 1 from public.personal_shooting_grid_rows where grid_id = source.id)
    then raise exception 'Cette grille ne contient aucune position.'; end if;

  insert into public.shooting_grids
    (team_id, owner_id, name, description, input_mode, fixed_value, court_schema_url, court_schema_data, movement_video_url, specialty)
  values
    (p_team_id, auth.uid(), source.name, source.description, source.input_mode, source.fixed_value,
     source.court_schema_url, source.court_schema_data, source.movement_video_url, source.specialty)
  returning id into copy_id;

  insert into public.shooting_grid_rows (grid_id, name, sort_order, target_attempts)
    select copy_id, name, sort_order, target_attempts
    from public.personal_shooting_grid_rows where grid_id = source.id;

  update public.shooting_grids set public_source_id = p_grid_id where id = copy_id;
  return copy_id;
end;
$$;

revoke all on function public.add_public_shooting_grid(uuid, uuid) from public, anon;
grant execute on function public.add_public_shooting_grid(uuid, uuid) to authenticated;

create function public.lock_public_shooting_grid_layout()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.public_source_id is not null and
     (old.public_source_id, old.team_id, old.owner_id, old.name, old.description, old.specialty,
      old.court_schema_url, old.court_schema_data, old.movement_video_url)
     is distinct from
     (new.public_source_id, new.team_id, new.owner_id, new.name, new.description, new.specialty,
      new.court_schema_url, new.court_schema_data, new.movement_video_url)
  then raise exception 'Seuls les paramètres de tir peuvent être modifiés sur cette grille.'; end if;
  return new;
end;
$$;

create trigger lock_public_shooting_grid_layout before update on public.shooting_grids
for each row execute function public.lock_public_shooting_grid_layout();

create function public.lock_public_shooting_grid_spots()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (tg_op <> 'INSERT' and exists (
    select 1 from public.shooting_grids g where g.id = old.grid_id and g.public_source_id is not null
  )) or (tg_op <> 'DELETE' and exists (
    select 1 from public.shooting_grids g where g.id = new.grid_id and g.public_source_id is not null
  )) then raise exception 'Les positions de cette grille sont verrouillées.'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger lock_public_shooting_grid_spots before insert or update or delete on public.shooting_grid_rows
for each row execute function public.lock_public_shooting_grid_spots();

