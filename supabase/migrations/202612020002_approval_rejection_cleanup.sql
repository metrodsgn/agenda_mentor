begin;

-- A failed approval can leave a deterministic event for recovery. Rejection
-- must retain a cleanup tombstone, including for late provider responses.
create or replace function public.decide_booking_request(p_booking_id uuid, p_decision text, p_note text default null)
returns setof public.bookings language plpgsql security invoker set search_path = '' as $$
begin
  if p_decision <> 'rejected' or char_length(coalesce(p_note, '')) > 1000 then return; end if;
  return query update public.bookings b set status = 'cancelled', approval_status = 'rejected', provisioning_status = 'complete',
    pending_cleanup_required = true, decision_at = clock_timestamp(), decision_note = nullif(btrim(p_note), ''), approval_operation_id = null, approval_locked_until = null
  where b.id = p_booking_id and b.status = 'pending' and b.approval_status = 'awaiting_approval'
    and b.provisioning_status in ('not_started','failed') and b.approval_expires_at > clock_timestamp()
    and b.start_at > clock_timestamp() returning b.*;
end;
$$;

revoke all on function public.decide_booking_request(uuid, text, text) from public, anon, authenticated;
grant execute on function public.decide_booking_request(uuid, text, text) to service_role;

-- Recover already rejected rows without deleting booking history.
update public.bookings set pending_cleanup_required = true
where status = 'cancelled' and approval_status = 'rejected';

-- Legacy cancellations received the initial approval column's default.
-- Normalize the business label without changing their technical state/history.
update public.bookings set approval_status = 'cancelled'
where status = 'cancelled' and approval_status = 'approved';

commit;
