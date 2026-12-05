alter table public.personal_shooting_grids
  add column if not exists catalog_only boolean not null default false;
