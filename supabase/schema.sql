-- The tables of the post office.
-- Paste all of this into the SQL Editor of the Supabase dashboard and run it once.
-- Running it a second time changes nothing and deletes nothing.

create table if not exists public.devices (
  id            uuid primary key default gen_random_uuid(),
  room          text not null check (char_length(room) between 6 and 40),
  label         text not null check (char_length(label) between 1 and 30),
  token_hash    text not null unique,   -- SHA-256 of the secret token. The token itself is never stored.
  subscription  jsonb,                  -- where to send notifications. Empty when the phone stopped them.
  endpoint_hash text,                   -- SHA-256 of the address inside the subscription, to find it again.
  created_at    timestamptz not null default now()
);

create table if not exists public.events (
  id         uuid primary key default gen_random_uuid(),
  device_id  uuid not null references public.devices (id) on delete cascade,
  room       text not null,             -- the room at the moment of sending
  label      text not null,             -- the name at the moment of sending
  kind       text not null,
  place      text check (char_length(place) <= 40),
  source     text not null check (source in ('tap', 'shortcut')),
  created_at timestamptz not null default now(),
  delivery   jsonb                      -- what the push service answered for each phone
);

create index if not exists devices_room          on public.devices (room);
create index if not exists devices_endpoint_hash on public.devices (endpoint_hash);
create index if not exists devices_created_at    on public.devices (created_at);
create index if not exists events_room_time      on public.events (room, created_at desc);
create index if not exists events_device_time    on public.events (device_id, created_at desc);

-- Lock the tables. Row level security is on and there is no policy, so the public keys see nothing.
alter table public.devices enable row level security;
alter table public.events  enable row level security;

-- Second lock: the public roles do not even get to ask.
revoke all on table public.devices from anon, authenticated;
revoke all on table public.events  from anon, authenticated;

-- Only the function gets in, with the key Supabase gives it.
grant select, insert, update on table public.devices to service_role;
grant select, insert, update on table public.events  to service_role;
