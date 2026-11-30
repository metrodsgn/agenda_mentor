alter table public.bookings
  drop constraint if exists bookings_status_check;

alter table public.bookings
  add constraint bookings_status_check check (status in ('pending', 'confirmed', 'cancelled'));

alter table public.bookings
  add column if not exists request_fingerprint text,
  add column if not exists email_sent boolean not null default false;

create index if not exists bookings_pending_created_at_idx
  on public.bookings (created_at)
  where status = 'pending';
