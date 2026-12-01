import { sendBookingEmail } from './booking-email';
import { invalidateMonthlyAvailabilityCache } from './monthly-availability-cache';
import { getSupabase } from './integrations';

type ExpiredRequest = {
  id: string;
  full_name: string;
  startup_name: string;
  email: string;
  format: 'online' | 'presencial';
  start_at: string;
  end_at: string;
  expiration_email_accepted?: boolean;
};

async function notifyExpiredRows(db: ReturnType<typeof getSupabase>, rows: ExpiredRequest[]) {
  const unique = new Map(rows.map(item => [item.id, item]));
  for (const row of unique.values()) {
    if (row.expiration_email_accepted) continue;
    const delivery = await sendBookingEmail({ kind: 'expired', bookingId: row.id, operationId: `expired-${row.id}`, fullName: row.full_name, startup: row.startup_name, email: row.email, format: row.format, startsAt: row.start_at, endsAt: row.end_at });
    if (delivery.participant && delivery.mentor) {
      await db.from('bookings').update({ expiration_email_accepted: true }).eq('id', row.id).eq('approval_status', 'expired');
    }
  }
}

export async function sweepBookingLifecycle(db: ReturnType<typeof getSupabase>) {
  const { data: completed, error: completionError } = await db.rpc('complete_past_bookings');
  if (completionError) return false;
  if (Number(completed) > 0) invalidateMonthlyAvailabilityCache();
  const { data, error } = await db.rpc('claim_expired_booking_requests');
  if (error || !Array.isArray(data)) return false;
  const expired = data as ExpiredRequest[];
  if (expired.length) invalidateMonthlyAvailabilityCache();
  await notifyExpiredRows(db, expired);
  return true;
}

export async function retryExpiredBookingNotices(db: ReturnType<typeof getSupabase>) {
  const { data, error } = await db.from('bookings')
    .select('id,full_name,startup_name,email,format,start_at,end_at,expiration_email_accepted')
    .eq('approval_status', 'expired').eq('expiration_email_accepted', false).limit(100);
  if (error || !Array.isArray(data)) return false;
  await notifyExpiredRows(db, data as ExpiredRequest[]);
  return true;
}
