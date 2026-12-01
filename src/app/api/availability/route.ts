import { NextRequest, NextResponse } from 'next/server';
import { getCalendarClient, getSupabase } from '@/lib/integrations';
import { TZ } from '@/lib/constants';
import { checkRequestRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { isValidIsoDate } from '@/lib/schedule';
import { reconcileAbandonedBookings } from '@/lib/booking-recovery';

export async function GET(request: NextRequest) {
  const limited = rateLimitResponse(checkRequestRateLimit(request, 'availability', 30, 10 * 60 * 1000));
  if (limited) return limited;
  const date = request.nextUrl.searchParams.get('date');
  if (!date || !isValidIsoDate(date)) return NextResponse.json({ error: 'Invalid date.' }, { status: 400 });
  if (process.env.BOOKING_MODE !== 'production') return NextResponse.json({ mode: 'demo', slots: [] });
  const db = getSupabase();
  let calendar;
  try {
    calendar = await getCalendarClient();
    if (!await reconcileAbandonedBookings(db, calendar)) return NextResponse.json({ error: 'Availability temporarily unavailable.' }, { status: 503 });
  } catch { return NextResponse.json({ error: 'Availability temporarily unavailable.' }, { status: 503 }); }
  const { data: settings, error: settingsError } = await db.from('mentor_settings').select('*').limit(1).single();
  if (settingsError || !settings) return NextResponse.json({ error: 'Availability temporarily unavailable.' }, { status: 503 });
  if (settings.blocked_dates?.includes(date)) return NextResponse.json({ mode: 'production', slots: [] });
  const weekday = String(new Date(`${date}T12:00:00-03:00`).getDay());
  const windows: string[] = settings.availability_overrides?.[date] ?? settings.availability?.[weekday] ?? [];
  const bufferMinutes = settings.session_buffer_minutes ?? 0;
  if (!Array.isArray(windows) || !Number.isInteger(bufferMinutes) || bufferMinutes < 0 || bufferMinutes > 180 || windows.some(window => {
    if (typeof window !== 'string') return true;
    const [from, to, extra] = window.split('-');
    return Boolean(extra) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(from || '') || !/^([01]\d|2[0-3]):[0-5]\d$/.test(to || '') || (from || '') >= (to || '');
  })) return NextResponse.json({ error: 'Availability temporarily unavailable.' }, { status: 503 });
  if (!windows.length) return NextResponse.json({ mode: 'production', slots: [] });
  const start = new Date(`${date}T00:00:00-03:00`);
  const end = new Date(`${date}T23:59:59-03:00`);
  let busy;
  try {
    ({ data: busy } = await calendar.freebusy.query({ requestBody: { timeMin: start.toISOString(), timeMax: end.toISOString(), timeZone: TZ, items: [{ id: process.env.GOOGLE_CALENDAR_ID || 'primary' }] } }));
  } catch {
    return NextResponse.json({ error: 'Availability temporarily unavailable.' }, { status: 503 });
  }
  const calendarId = process.env.GOOGLE_CALENDAR_ID || 'primary';
  const calendarAvailability = busy.calendars?.[calendarId];
  if (!calendarAvailability || calendarAvailability.errors?.length || !Array.isArray(calendarAvailability.busy)) return NextResponse.json({ error: 'Availability temporarily unavailable.' }, { status: 503 });
  const conflicts = calendarAvailability.busy;
  const { data: own, error: bookingsError } = await db.from('bookings').select('start_at,end_at').in('status', ['pending', 'confirmed']).lt('start_at', end.toISOString()).gt('end_at', start.toISOString());
  if (bookingsError || !own) return NextResponse.json({ error: 'Availability temporarily unavailable.' }, { status: 503 });
  const occupied = [...conflicts, ...own.map((b: { start_at:string;end_at:string }) => ({ start: b.start_at, end: b.end_at }))];
  const slots: string[] = [];
  for (const window of windows) {
    const [from, to] = window.split('-');
    const [fh, fm] = from.split(':').map(Number); const [th, tm] = to.split(':').map(Number);
    for (let minutes = fh * 60 + fm; minutes + 60 <= th * 60 + tm; minutes += 60 + Number(bufferMinutes || 0)) {
      const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
      const slotStart = new Date(`${date}T${time}:00-03:00`); const slotEnd = new Date(slotStart.getTime() + 60 * 60000);
      if (slotStart.getTime() > Date.now() && !occupied.some(b => new Date(b.start!).getTime() < slotEnd.getTime() && new Date(b.end!).getTime() > slotStart.getTime())) slots.push(time);
    }
  }
  return NextResponse.json({ mode: 'production', slots });
}
