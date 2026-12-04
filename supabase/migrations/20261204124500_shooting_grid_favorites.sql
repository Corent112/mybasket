create table public.shooting_grid_favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  grid_id uuid not null references public.personal_shooting_grids(id) on delete cascade,
  primary key (user_id, grid_id)
);

create index shooting_grid_favorites_grid_id_idx on public.shooting_grid_favorites(grid_id);

alter table public.shooting_grid_favorites enable row level security;
grant select, insert, delete on public.shooting_grid_favorites to authenticated;

create policy "Users read their shooting grid favorites" on public.shooting_grid_favorites
  for select to authenticated using (user_id = (select auth.uid()));

create policy "Users can star published shooting grids" on public.shooting_grid_favorites
  for insert to authenticated with check (
    user_id = (select auth.uid()) and exists (
      select 1 from public.personal_shooting_grids grid where grid.id = grid_id and grid.is_published
    )
  );

create policy "Users remove their shooting grid favorites" on public.shooting_grid_favorites
  for delete to authenticated using (user_id = (select auth.uid()));
