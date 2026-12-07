alter table public.club_event_recipients
  add column if not exists transport_response text,
  add column if not exists transport_seats integer;
