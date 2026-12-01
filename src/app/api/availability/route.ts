import { NextRequest, NextResponse } from 'next/server';
import { getCalendarClient, getSupabase } from '@/lib/integrations';
import { TZ } from '@/lib/constants';
import { checkRequestRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { isValidIsoDate } from '@/lib/schedule';
import { reconcileAbandonedBookings } from '@/lib/booking-recovery';
import { availabilityRange, availabilitySettingsSchema, calculateAvailableDays, datesInMonth, type AvailableDays } from '@/lib/availability-slots';

const unavailable = () => NextResponse.json({ error: 'Availability temporarily unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request: NextRequest) {
  const limited = rateLimitResponse(checkRequestRateLimit(request, 'availability', 30, 10 * 60 * 1000));
  if (limited) return limited;
  const date = request.nextUrl.searchParams.get('date');
  const month = request.nextUrl.searchParams.get('month');
  const dates = month ? datesInMonth(month) : date && isValidIsoDate(date) ? [date] : null;
  if (!dates || (date !== null && month !== null)) return NextResponse.json({ error: 'Invalid date or month.' }, { status: 400 });
  const mode = process.env.BOOKING_MODE === 'production' ? 'production' : 'demo';
  const respond = (days: AvailableDays) => NextResponse.json(month ? { mode, month, days } : { mode, slots: days[date!] }, { headers: { 'Cache-Control': 'no-store' } });
  const empty = Object.fromEntries(dates.map(day => [day, [] as string[]]));
  const { start, end } = availabilityRange(dates);
  if (mode === 'demo' || end.getTime() <= Date.now()) return respond(empty);

  try {
    const db = getSupabase();
    const calendar = await getCalendarClient();
    if (!await reconcileAbandonedBookings(db, calendar)) return unavailable();
    const { data: settings, error: settingsError } = await db.from('mentor_settings').select('availability,availability_overrides,blocked_dates,session_buffer_minutes').limit(1).single();
    const parsed = availabilitySettingsSchema.safeParse(settings);
    if (settingsError || !parsed.success) return unavailable();
    if (!Object.values(calculateAvailableDays(dates, parsed.data, [], Date.now())).some(slots => slots.length)) return respond(empty);

    const calendarId = process.env.GOOGLE_CALENDAR_ID || 'primary';
    const { data: busy } = await calendar.freebusy.query({ requestBody: { timeMin: start.toISOString(), timeMax: end.toISOString(), timeZone: TZ, items: [{ id: calendarId }] } }, { timeout: 20_000, retry: false });
    const calendarAvailability = busy.calendars?.[calendarId];
    if (!calendarAvailability || calendarAvailability.errors?.length || !Array.isArray(calendarAvailability.busy)) return unavailable();
    const { data: own, error: bookingsError, count } = await db.from('bookings').select('start_at,end_at', { count: 'exact' }).in('status', ['pending', 'confirmed']).lt('start_at', end.toISOString()).gt('end_at', start.toISOString());
    // Never interpret a result truncated by the Supabase row limit as free time.
    if (bookingsError || !Array.isArray(own) || count !== own.length) return unavailable();
    const occupied = [...calendarAvailability.busy, ...own.map((booking: { start_at: string; end_at: string }) => ({ start: booking.start_at, end: booking.end_at }))];
    return respond(calculateAvailableDays(dates, parsed.data, occupied, Date.now()));
  } catch {
    return unavailable();
  }
}
