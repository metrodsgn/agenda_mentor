begin;

-- Business approval state is separate from technical provisioning state.
alter table public.bookings
  add column if not exists approval_status text not null default 'approved',
  add column if not exists provisioning_status text not null default 'complete',
  add column if not exists approval_expires_at timestamptz,
  add column if not exists approval_operation_id uuid,
  add column if not exists approval_locked_until timestamptz,
  add column if not exists decision_at timestamptz,
  add column if not exists decision_note text,
  add column if not exists request_email_accepted boolean not null default false,
  add column if not exists decision_email_accepted boolean not null default false,
  add column if not exists expiration_email_accepted boolean not null default false;

alter table public.bookings
  add constraint bookings_approval_status_check check (approval_status in ('awaiting_approval','approved','rejected','expired','cancelled','completed')),
  add constraint bookings_provisioning_status_check check (provisioning_status in ('not_started','processing','complete','failed')),
  add constraint bookings_decision_note_length_check check (decision_note is null or char_length(decision_note) <= 1000);

-- Existing rows and requests from the previous application version stay
-- eligible for the 15-minute cleanup. The previous version relies on the
-- new column defaults, so its in-flight rows may have provisioning_status=complete.
update public.bookings set approval_status = 'approved', provisioning_status = 'processing' where status = 'pending';

create index if not exists bookings_waiting_approval_idx
  on public.bookings (approval_expires_at, start_at)
  where approval_status = 'awaiting_approval' and status = 'pending';

-- The existing 15-minute process recovery applies only to legacy provisioning
-- rows. Newly submitted requests remain pending for mentor approval.
create or replace function public.claim_abandoned_booking_cleanup()
returns table (id uuid, idempotency_key uuid, google_event_id text)
language plpgsql security invoker set search_path = '' as $$
begin
  with abandoned as (
    select b.id from public.bookings b
    where b.status = 'pending' and b.approval_status = 'approved'
      and b.provisioning_status in ('processing','complete') and b.created_at <= clock_timestamp() - interval '15 minutes'
    order by b.created_at, b.id limit 10 for update skip locked
  )
  update public.bookings b set status = 'cancelled', pending_cleanup_required = true
  from abandoned a where b.id = a.id;

  return query
  with candidates as (
    select b.id from public.bookings b where b.status = 'cancelled' and b.pending_cleanup_required
      and (b.pending_cleanup_checked_at is null or b.pending_cleanup_checked_at <= clock_timestamp() - interval '1 minute')
    order by b.pending_cleanup_checked_at nulls first, b.id limit 10 for update skip locked
  )
  update public.bookings b set pending_cleanup_checked_at = clock_timestamp()
  from candidates c where b.id = c.id
  returning b.id, b.idempotency_key, b.google_event_id;
end;
$$;
revoke all on function public.claim_abandoned_booking_cleanup() from public, anon, authenticated;
grant execute on function public.claim_abandoned_booking_cleanup() to service_role;

create or replace function public.claim_booking_approval(p_booking_id uuid, p_operation_id uuid, p_lease_seconds integer default 120)
returns setof public.bookings language sql security invoker set search_path = '' as $$
  update public.bookings b
  set provisioning_status = 'processing', approval_operation_id = p_operation_id,
      approval_locked_until = clock_timestamp() + make_interval(secs => greatest(30, least(p_lease_seconds, 300)))
  where b.id = p_booking_id and b.status = 'pending' and b.approval_status = 'awaiting_approval'
    and b.approval_expires_at > clock_timestamp() and b.start_at > clock_timestamp()
    and (b.approval_locked_until is null or b.approval_locked_until <= clock_timestamp())
  returning b.*;
$$;

create or replace function public.finish_booking_approval(p_booking_id uuid, p_operation_id uuid, p_google_event_id text, p_meet_url text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare changed integer;
begin
  update public.bookings b set status = 'confirmed', approval_status = 'approved', provisioning_status = 'complete',
    google_event_id = p_google_event_id, meet_url = p_meet_url, decision_at = clock_timestamp(),
    approval_operation_id = null, approval_locked_until = null
  where b.id = p_booking_id and b.status = 'pending' and b.approval_status = 'awaiting_approval'
    and b.provisioning_status = 'processing' and b.approval_operation_id = p_operation_id
    and b.approval_locked_until > clock_timestamp() and b.approval_expires_at > clock_timestamp() and b.start_at > clock_timestamp();
  get diagnostics changed = row_count;
  return changed = 1;
end;
$$;

create or replace function public.release_booking_approval(p_booking_id uuid, p_operation_id uuid, p_failed boolean default false)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare changed integer;
begin
  update public.bookings b set provisioning_status = case when p_failed then 'failed' else 'not_started' end,
    approval_operation_id = null, approval_locked_until = null
  where b.id = p_booking_id and b.status = 'pending' and b.approval_status = 'awaiting_approval'
    and b.approval_operation_id = p_operation_id;
  get diagnostics changed = row_count;
  return changed = 1;
end;
$$;

create or replace function public.decide_booking_request(p_booking_id uuid, p_decision text, p_note text default null)
returns setof public.bookings language plpgsql security invoker set search_path = '' as $$
begin
  if p_decision <> 'rejected' or char_length(coalesce(p_note, '')) > 1000 then return; end if;
  return query update public.bookings b set status = 'cancelled', approval_status = 'rejected', provisioning_status = 'complete',
    decision_at = clock_timestamp(), decision_note = nullif(btrim(p_note), ''), approval_operation_id = null, approval_locked_until = null
  where b.id = p_booking_id and b.status = 'pending' and b.approval_status = 'awaiting_approval'
    and b.provisioning_status in ('not_started','failed') and b.approval_expires_at > clock_timestamp()
    and b.start_at > clock_timestamp() returning b.*;
end;
$$;

create or replace function public.complete_past_bookings()
returns integer language plpgsql security invoker set search_path = '' as $$
declare changed integer;
begin
  update public.bookings b set approval_status = 'completed', decision_at = coalesce(b.decision_at, clock_timestamp())
  where b.status = 'confirmed' and b.approval_status = 'approved' and b.end_at <= clock_timestamp();
  get diagnostics changed = row_count;
  return changed;
end;
$$;

create or replace function public.claim_expired_booking_requests()
returns setof public.bookings language sql security invoker set search_path = '' as $$
  with expired as (
    select b.id from public.bookings b where b.status = 'pending' and b.approval_status = 'awaiting_approval'
      and (b.provisioning_status in ('not_started','failed') or (b.provisioning_status = 'processing' and b.approval_locked_until <= clock_timestamp()))
      and (b.approval_expires_at <= clock_timestamp() or b.start_at <= clock_timestamp())
      and (b.approval_locked_until is null or b.approval_locked_until <= clock_timestamp())
    order by b.approval_expires_at, b.id limit 100 for update skip locked
  )
  update public.bookings b set status = 'cancelled', approval_status = 'expired', provisioning_status = 'complete',
    decision_at = clock_timestamp(), approval_operation_id = null, approval_locked_until = null, pending_cleanup_required = true
  from expired e where b.id = e.id returning b.*;
$$;

revoke all on function public.claim_booking_approval(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.finish_booking_approval(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.release_booking_approval(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.decide_booking_request(uuid, text, text) from public, anon, authenticated;
revoke all on function public.complete_past_bookings() from public, anon, authenticated;
revoke all on function public.claim_expired_booking_requests() from public, anon, authenticated;
grant execute on function public.claim_booking_approval(uuid, uuid, integer) to service_role;
grant execute on function public.finish_booking_approval(uuid, uuid, text, text) to service_role;
grant execute on function public.release_booking_approval(uuid, uuid, boolean) to service_role;
grant execute on function public.decide_booking_request(uuid, text, text) to service_role;
grant execute on function public.complete_past_bookings() to service_role;
grant execute on function public.claim_expired_booking_requests() to service_role;

commit;
