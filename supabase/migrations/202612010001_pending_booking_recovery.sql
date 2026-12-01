begin;

alter table public.bookings drop constraint if exists bookings_no_overlap;
alter table public.bookings add constraint bookings_no_overlap
  exclude using gist (tstzrange(start_at, end_at, '[)') with &&)
  where (status in ('pending', 'confirmed'));

-- Keep tombstones: an interrupted Calendar insert can complete after cancellation.
alter table public.bookings
  add column if not exists pending_cleanup_required boolean not null default false,
  add column if not exists pending_cleanup_checked_at timestamptz;

create index if not exists bookings_pending_cleanup_idx
  on public.bookings (pending_cleanup_checked_at nulls first)
  where status = 'cancelled' and pending_cleanup_required;

-- Only the server service role can expire reservations and claim cleanup batches.
-- Row locks serialize expiration against confirmation; batches avoid unbounded work.
create or replace function public.claim_abandoned_booking_cleanup()
returns table (id uuid, idempotency_key uuid, google_event_id text)
language plpgsql
security invoker
set search_path = ''
as $$
begin
  with abandoned as (
    select b.id from public.bookings b
    where b.status = 'pending' and b.created_at <= now() - interval '15 minutes'
    order by b.created_at, b.id
    limit 10
    for update skip locked
  )
  update public.bookings b
  set status = 'cancelled', pending_cleanup_required = true
  from abandoned a where b.id = a.id;

  return query
  with candidates as (
    select b.id from public.bookings b
    where b.status = 'cancelled' and b.pending_cleanup_required
      and (b.pending_cleanup_checked_at is null or b.pending_cleanup_checked_at <= now() - interval '1 minute')
    order by b.pending_cleanup_checked_at nulls first, b.id
    limit 10
    for update skip locked
  )
  update public.bookings b
  set pending_cleanup_checked_at = now()
  from candidates c where b.id = c.id
  returning b.id, b.idempotency_key, b.google_event_id;
end;
$$;

revoke all on function public.claim_abandoned_booking_cleanup() from public, anon, authenticated;
grant execute on function public.claim_abandoned_booking_cleanup() to service_role;

commit;
