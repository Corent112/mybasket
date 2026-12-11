alter table public.scouting_player_shares add column can_edit boolean not null default false;

create table public.scouting_copy_offers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  recipient_email text not null,
  player_id text not null,
  snapshot jsonb not null,
  unique (owner_id, player_id, recipient_id),
  check (owner_id <> recipient_id)
);
create index scouting_copy_offers_recipient_idx on public.scouting_copy_offers(recipient_id);
alter table public.scouting_copy_offers enable row level security;
revoke all on public.scouting_copy_offers from public, anon, authenticated;
grant select (id, owner_id, recipient_id, recipient_email, player_id), delete on public.scouting_copy_offers to authenticated;

create policy "Owners list pending scouting copies" on public.scouting_copy_offers
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "Owners cancel pending scouting copies" on public.scouting_copy_offers
  for delete to authenticated using (owner_id = (select auth.uid()));

create function scouting_private.offer_player(p_player_id text, p_email text, p_mode text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  sender uuid := auth.uid();
  recipient uuid;
  card jsonb;
begin
  if sender is null or p_mode is null or p_mode not in ('read', 'edit', 'copy') then return false; end if;
  select p into card from public.player_scouting_workspaces w
    cross join lateral jsonb_array_elements(w.players) p
    where w.owner_id = sender and p->>'id' = p_player_id;
  if card is null then return false; end if;
  select u.id into recipient from auth.users u
    where lower(u.email) = lower(trim(p_email)) and u.email_confirmed_at is not null
      and u.id <> sender and u.deleted_at is null and not u.is_sso_user;
  if recipient is null then return false; end if;

  if p_mode = 'copy' then
    insert into public.scouting_copy_offers (owner_id, recipient_id, recipient_email, player_id, snapshot)
      values (sender, recipient, lower(trim(p_email)), p_player_id, card #- '{fields,scoutingGroup}')
      on conflict (owner_id, player_id, recipient_id) do update
        set snapshot = excluded.snapshot, recipient_email = excluded.recipient_email;
  else
    insert into public.scouting_player_shares (owner_id, player_id, recipient_id, recipient_email, can_edit)
      values (sender, p_player_id, recipient, lower(trim(p_email)), p_mode = 'edit')
      on conflict (owner_id, player_id, recipient_id) do update
        set can_edit = excluded.can_edit, recipient_email = excluded.recipient_email;
  end if;
  return true;
end;
$$;

create function scouting_private.incoming_cards()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'shares', coalesce((
      select jsonb_agg(jsonb_build_object('sender_id', s.owner_id, 'player', p #- '{fields,scoutingGroup}',
        'can_edit', s.can_edit, 'revision', w.revision))
      from public.scouting_player_shares s
      join public.player_scouting_workspaces w on w.owner_id = s.owner_id
      cross join lateral jsonb_array_elements(w.players) p
      where s.recipient_id = (select auth.uid()) and p->>'id' = s.player_id
    ), '[]'::jsonb),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'nom', o.snapshot #>> '{fields,nom}',
        'prenom', o.snapshot #>> '{fields,prenom}', 'sender_email', u.email))
      from public.scouting_copy_offers o join auth.users u on u.id = o.owner_id
      where o.recipient_id = (select auth.uid())
    ), '[]'::jsonb)
  );
$$;

create function scouting_private.answer_copy(p_offer_id uuid, p_accept boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  recipient uuid := auth.uid();
  card jsonb;
begin
  if recipient is null or p_accept is null then return false; end if;
  delete from public.scouting_copy_offers where id = p_offer_id and recipient_id = recipient
    returning snapshot into card;
  if not found then return false; end if;
  if p_accept then
    card := jsonb_set(card, '{id}', to_jsonb(p_offer_id::text));
    insert into public.player_scouting_workspaces as w (owner_id, players)
      values (recipient, jsonb_build_array(card))
      on conflict (owner_id) do update
        set players = w.players || excluded.players, revision = w.revision + 1;
  end if;
  return true;
end;
$$;

create function scouting_private.edit_shared_card(p_owner uuid, p_player_id text, p_revision integer, p_card jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  editor uuid := auth.uid();
  current_revision integer;
  cards jsonb;
  card_index integer;
  original jsonb;
  next_card jsonb;
  group_id jsonb;
begin
  if editor is null then return 'forbidden'; end if;
  if jsonb_typeof(p_card) is distinct from 'object'
    or jsonb_typeof(p_card->'fields') is distinct from 'object'
    or jsonb_typeof(p_card->'positions') is distinct from 'array'
    or octet_length(p_card::text) > 4000000
    or exists (select 1 from jsonb_each(p_card->'fields') f where jsonb_typeof(f.value) <> 'string') then
    return 'invalid';
  end if;
  if exists (select 1 from jsonb_array_elements(p_card->'positions') p where p not in ('"1"', '"2"', '"3"', '"4"', '"5"'))
    or coalesce(p_card->>'primaryPosition', '') not in ('', '1', '2', '3', '4', '5') then
    return 'invalid';
  end if;

  perform 1 from public.scouting_player_shares s
    where s.owner_id = p_owner and s.player_id = p_player_id and s.recipient_id = editor and s.can_edit
    for share;
  if not found then return 'forbidden'; end if;

  select w.players, w.revision into cards, current_revision
    from public.player_scouting_workspaces w where w.owner_id = p_owner for update;
  select (n - 1)::integer, p into card_index, original
    from jsonb_array_elements(cards) with ordinality as players(p, n)
    where p->>'id' = p_player_id limit 1;
  if not found then return 'forbidden'; end if;
  if current_revision is distinct from p_revision then return 'conflict'; end if;

  if p_card ? 'photo' and p_card->'photo' is distinct from original->'photo'
    and coalesce(p_card->>'photo', '') !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$' then
    return 'invalid';
  end if;

  next_card := (p_card #- '{fields,scoutingGroup}') || jsonb_build_object('id', p_player_id);
  group_id := original #> '{fields,scoutingGroup}';
  if group_id is not null then
    next_card := jsonb_set(next_card, '{fields,scoutingGroup}', group_id);
  end if;
  update public.player_scouting_workspaces
    set players = jsonb_set(cards, array[card_index::text], next_card, false), revision = current_revision + 1
    where owner_id = p_owner;
  return 'saved';
end;
$$;

create function public.offer_scouting_player(p_player_id text, p_email text, p_mode text)
returns boolean language sql set search_path = '' as $$
  select scouting_private.offer_player(p_player_id, p_email, p_mode);
$$;

create function public.incoming_scouting_cards()
returns jsonb language sql stable set search_path = '' as $$
  select scouting_private.incoming_cards();
$$;

create function public.answer_scouting_copy(p_offer_id uuid, p_accept boolean)
returns boolean language sql set search_path = '' as $$
  select scouting_private.answer_copy(p_offer_id, p_accept);
$$;

create function public.edit_shared_scouting_card(p_owner uuid, p_player_id text, p_revision integer, p_card jsonb)
returns text language sql set search_path = '' as $$
  select scouting_private.edit_shared_card(p_owner, p_player_id, p_revision, p_card);
$$;

revoke all on function scouting_private.offer_player(text,text,text), scouting_private.incoming_cards(),
  scouting_private.answer_copy(uuid,boolean), scouting_private.edit_shared_card(uuid,text,integer,jsonb),
  public.offer_scouting_player(text,text,text), public.incoming_scouting_cards(),
  public.answer_scouting_copy(uuid,boolean), public.edit_shared_scouting_card(uuid,text,integer,jsonb)
  from public, anon, authenticated;
grant execute on function scouting_private.offer_player(text,text,text), scouting_private.incoming_cards(),
  scouting_private.answer_copy(uuid,boolean), scouting_private.edit_shared_card(uuid,text,integer,jsonb),
  public.offer_scouting_player(text,text,text), public.incoming_scouting_cards(),
  public.answer_scouting_copy(uuid,boolean), public.edit_shared_scouting_card(uuid,text,integer,jsonb)
  to authenticated;
