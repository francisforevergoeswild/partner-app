-- The tables of the post office.
-- Paste all of this into the SQL Editor of the Supabase dashboard and run it once.
-- Running it a second time changes nothing and deletes nothing.
-- The tables "devices" and "events" of the first test are left alone. Nothing uses them any more.

create table if not exists public.pairs (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  invite_hash       text unique,          -- SHA-256 of the invite code. Empty once the code is used.
  invite_expires_at timestamptz,
  completed_at      timestamptz           -- when the first code was used. Empty means nobody ever joined.
);

create table if not exists public.people (
  id               uuid primary key default gen_random_uuid(),
  pair_id          uuid not null references public.pairs (id) on delete cascade,
  seat             smallint not null check (seat in (1, 2)),   -- a pair has two seats, so never a third person
  name             text not null check (char_length(name) between 1 and 30),
  partner_nickname text check (char_length(partner_nickname) between 1 and 30),
  token_hash       text not null unique,  -- SHA-256 of the secret token. The token itself is never stored.
  cat              jsonb,                 -- the look of this person's cat. Empty means the first cat.
  places           jsonb not null default '[]',   -- names like "Home". Only names. There is no position anywhere in here.
  paused_at        timestamptz,           -- empty means sharing
  created_at       timestamptz not null default now(),
  leaving_at       timestamptz,           -- set while everything of this person is being deleted
  partner_left_at  timestamptz,           -- when the person on the other side deleted everything
  unique (pair_id, seat)
);

create table if not exists public.phones (
  id            uuid primary key default gen_random_uuid(),
  person_id     uuid not null references public.people (id) on delete cascade,
  subscription  jsonb not null,           -- where to send notifications
  endpoint_hash text not null unique,     -- SHA-256 of the address inside the subscription, to find it again
  created_at    timestamptz not null default now(),
  last_ok_at    timestamptz,              -- the last time the push service took a notice for this phone
  dead_at       timestamptz               -- set when this phone can no longer be reached. 30 days later the row goes.
);

-- A notice goes after 30 days.
create table if not exists public.notices (
  id         uuid primary key default gen_random_uuid(),
  pair_id    uuid not null references public.pairs (id) on delete cascade,
  person_id  uuid not null references public.people (id) on delete cascade,   -- who it is about
  kind       text not null check (char_length(kind) between 1 and 20),
  place      text check (char_length(place) between 1 and 30),
  text       text check (char_length(text) between 1 and 80),
  source     text not null check (source in ('tap', 'shortcut')),
  created_at timestamptz not null default now(),
  delivery   jsonb                        -- what the push service answered
);

-- A post stays until the one who sent it removes it.
create table if not exists public.posts (
  id         uuid primary key default gen_random_uuid(),
  pair_id    uuid not null references public.pairs (id) on delete cascade,
  person_id  uuid not null references public.people (id) on delete cascade,   -- who sent it
  type       text not null check (type in ('quote', 'song', 'picture')),
  body       jsonb not null,              -- the words. A picture itself lies in the bucket, at pair_id/person_id/id.jpg
  created_at timestamptz not null default now(),
  seen       boolean not null default false   -- the other one opened it. The sender is never told, and nobody learns when.
);

-- One thing a phone says by itself. Each has a key of its own, which goes into a Shortcut and can do
-- nothing but send this one notice.
create table if not exists public.automations (
  id            uuid primary key default gen_random_uuid(),
  person_id     uuid not null references public.people (id) on delete cascade,
  kind          text not null check (char_length(kind) between 1 and 20),
  place         text check (char_length(place) between 1 and 30),   -- empty when the kind has none
  key_hash      text not null unique,     -- SHA-256 of the key. The key itself is never stored.
  created_at    timestamptz not null default now(),
  first_used_at timestamptz,              -- the first notice that came in with this key
  last_used_at  timestamptz,
  uses          integer not null default 0
);

-- What the limits count: notices and posts of a person, and new pairs, pictures, wrong codes and wrong keys from
-- one internet address. Who it was is only a salted hash. The post office deletes these rows after a day.
create table if not exists public.uses (
  id         uuid primary key default gen_random_uuid(),
  who        text not null,
  created_at timestamptz not null default now()
);

create index if not exists pairs_invite_ends     on public.pairs (invite_expires_at);
create index if not exists people_leaving        on public.people (leaving_at) where leaving_at is not null;
create index if not exists phones_person         on public.phones (person_id);
create index if not exists phones_dead           on public.phones (dead_at) where dead_at is not null;
create index if not exists notices_person_time   on public.notices (person_id, created_at desc);
create index if not exists notices_pair          on public.notices (pair_id);
create index if not exists notices_time          on public.notices (created_at);
create index if not exists posts_pair_time       on public.posts (pair_id, created_at desc);
create index if not exists posts_person_time     on public.posts (person_id, created_at desc);
create unique index if not exists automations_once on public.automations (person_id, kind, coalesce(place, ''));
create index if not exists uses_who_time         on public.uses (who, created_at desc);
create index if not exists uses_time             on public.uses (created_at);

-- Lock the tables. Row level security is on and there is no policy, so the public keys see nothing.
alter table public.pairs       enable row level security;
alter table public.people      enable row level security;
alter table public.phones      enable row level security;
alter table public.notices     enable row level security;
alter table public.posts       enable row level security;
alter table public.automations enable row level security;
alter table public.uses        enable row level security;

-- Second lock: the public roles do not even get to ask.
revoke all
  on table public.pairs, public.people, public.phones, public.notices, public.posts, public.automations, public.uses
  from anon, authenticated;

-- Only the post office gets in, with the secret key Supabase gives it.
grant select, insert, update, delete
  on table public.pairs, public.people, public.phones, public.notices, public.posts, public.automations, public.uses
  to service_role;

-- The private store for pictures. Without a policy nobody but the post office can open it.
-- It takes nothing but JPEG pictures of at most 500 KB, which is also the limit of the post office.
-- If a bucket with this name is already there, it is made private and its files stay.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pictures', 'pictures', false, 512000, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
