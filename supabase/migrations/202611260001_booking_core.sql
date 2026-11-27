create extension if not exists pgcrypto;

create table if not exists public.mentor_settings (
  id uuid primary key default gen_random_uuid(),
  mentor_name text not null default 'Humberto Mascarenhas',
  timezone text not null default 'America/Fortaleza',
  session_duration_minutes integer not null default 60 check (session_duration_minutes = 60),
  session_buffer_minutes integer not null default 30 check (session_buffer_minutes between 0 and 180),
  format text not null default 'both' check (format in ('online','presencial','both')),
  availability jsonb not null default '{"1":["09:00-12:00","13:00-17:00"],"2":["09:00-12:00","13:00-17:00"],"3":["09:00-12:00","13:00-17:00"],"4":["09:00-12:00","13:00-17:00"],"5":["09:00-12:00","13:00-17:00"]}'::jsonb,
  blocked_dates date[] not null default '{}',
  updated_at timestamptz not null default now()
);
insert into public.mentor_settings (id) values ('11111111-1111-4111-8111-111111111111') on conflict (id) do nothing;

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  start_at timestamptz not null,
  end_at timestamptz not null,
  timezone text not null default 'America/Fortaleza',
  full_name text not null,
  startup_name text not null,
  email text not null,
  whatsapp text not null,
  format text not null check (format in ('online','presencial')),
  priority_1 text not null check (priority_1 in ('valor','branding','propriedade','diagnostico','proximos')),
  priority_2 text not null check (priority_2 in ('valor','branding','propriedade','diagnostico','proximos')),
  challenge text,
  status text not null default 'confirmed' check (status in ('confirmed','cancelled')),
  google_event_id text unique,
  idempotency_key uuid not null unique,
  meet_url text,
  consent_at timestamptz not null,
  consent_version text not null,
  created_at timestamptz not null default now(),
  constraint booking_distinct_axes check (priority_1 <> priority_2),
  constraint booking_duration check (end_at = start_at + interval '60 minutes')
);

-- Database exclusion handles two concurrent requests racing for the same hour.
create extension if not exists btree_gist;
alter table public.bookings drop constraint if exists bookings_no_overlap;
alter table public.bookings add constraint bookings_no_overlap
  exclude using gist (tstzrange(start_at, end_at, '[)') with &&)
  where (status = 'confirmed');

create table if not exists public.google_oauth_tokens (
  id integer primary key default 1 check (id = 1),
  encrypted_refresh_token text not null,
  scopes text[] not null,
  connected_email text,
  updated_at timestamptz not null default now()
);

alter table public.mentor_settings enable row level security;
alter table public.bookings enable row level security;
alter table public.google_oauth_tokens enable row level security;
-- No anon/authenticated policies: server service-role only. Do not expose service role key.
