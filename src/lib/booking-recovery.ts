import type { getCalendarClient, getSupabase } from './integrations';

export const PENDING_BOOKING_TTL_MS = 15 * 60_000;

export function bookingEventId(idempotencyKey: string) {
  return idempotencyKey.replaceAll('-', '').toLowerCase();
}

export function isMissingCalendarEvent(error: unknown) {
  const detail = error as { code?: number; response?: { status?: number } } | null;
  const status = detail?.response?.status ?? detail?.code;
  return status === 404 || status === 410;
}

// Cancellation is durable before Calendar cleanup. Tombstones are checked again
// even after a 404, so late inserts by an interrupted worker remain discoverable.
export async function reconcileAbandonedBookings(
  db: ReturnType<typeof getSupabase>,
  calendar: Awaited<ReturnType<typeof getCalendarClient>>,
) {
  const { data, error } = await db.rpc('claim_abandoned_booking_cleanup');
  if (error || !Array.isArray(data)) return false;
  const results = await Promise.all((data as { id: string; idempotency_key: string; google_event_id: string | null }[]).map(async booking => {
    const ids = new Set([bookingEventId(booking.idempotency_key), ...(booking.google_event_id ? [booking.google_event_id] : [])]);
    const deleted = await Promise.all([...ids].map(async eventId => {
      try {
        await calendar.events.delete({ calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary', eventId }, { timeout: 20_000, retry: false });
      } catch (error) {
        return isMissingCalendarEvent(error);
      }
      return true;
    }));
    return deleted.every(Boolean);
  }));
  return results.every(Boolean);
}
