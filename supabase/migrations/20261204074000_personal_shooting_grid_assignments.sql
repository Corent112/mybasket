alter table public.shooting_grids
  add column assignment_active boolean not null default true;

create or replace function public.add_public_shooting_grid(p_grid_id uuid, p_team_id uuid)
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
  if found then
    update public.shooting_grids set assignment_active = true where id = copy_id and not assignment_active;
    return copy_id;
  end if;

  select * into source from public.personal_shooting_grids where id = p_grid_id and (is_published or owner_id = auth.uid());
  if not found then raise exception 'Cette grille de tir est indisponible.'; end if;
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

create function public.update_personal_shooting_grid_assignments(p_grid_id uuid, p_add uuid[], p_remove uuid[])
returns void language plpgsql security invoker set search_path = '' as $$
declare
  target_team uuid;
begin
  if auth.uid() is null or not exists (
    select 1 from public.personal_shooting_grids where id = p_grid_id and owner_id = auth.uid()
  ) then raise exception 'Cette grille personnelle est indisponible.'; end if;

  for target_team in
    select distinct team from unnest(coalesce(p_add, array[]::uuid[]) || coalesce(p_remove, array[]::uuid[])) as targets(team)
    order by team
  loop
    if not exists (select 1 from public.teams where id = target_team and user_id = auth.uid()) then
      raise exception 'Équipe non accessible.';
    end if;
    if target_team = any(coalesce(p_add, array[]::uuid[])) then
      perform public.add_public_shooting_grid(p_grid_id, target_team);
    else
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_grid_id::text || ':' || target_team::text, 0));
      update public.shooting_grids set assignment_active = false, share_enabled = false
        where team_id = target_team and public_source_id = p_grid_id and assignment_active;
    end if;
  end loop;
end;
$$;

revoke all on function public.update_personal_shooting_grid_assignments(uuid, uuid[], uuid[]) from public, anon;
grant execute on function public.update_personal_shooting_grid_assignments(uuid, uuid[], uuid[]) to authenticated;
