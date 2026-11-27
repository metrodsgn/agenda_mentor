import { NextRequest, NextResponse } from 'next/server';
import { getCalendarClient, getSupabase } from '@/lib/integrations';
import { TZ } from '@/lib/constants';

export async function GET(request: NextRequest) {
  const date = request.nextUrl.searchParams.get('date');
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: 'Invalid date.' }, { status: 400 });
  if (!Number.isFinite(new Date(`${date}T12:00:00-03:00`).getTime())) return NextResponse.json({ error: 'Invalid date.' }, { status: 400 });
  if (process.env.BOOKING_MODE !== 'production') return NextResponse.json({ mode: 'demo', slots: [] });
  const db = getSupabase();
  const { data: settings } = await db.from('mentor_settings').select('*').limit(1).single();
  if (!settings || settings.blocked_dates?.includes(date)) return NextResponse.json({ mode: 'production', slots: [] });
  const weekday = String(new Date(`${date}T12:00:00-03:00`).getDay());
  const windows: string[] = settings.availability_overrides?.[date] ?? settings.availability?.[weekday] ?? [];
  if (!windows.length) return NextResponse.json({ mode: 'production', slots: [] });
  const calendar = await getCalendarClient();
  const start = new Date(`${date}T00:00:00-03:00`);
  const end = new Date(`${date}T23:59:59-03:00`);
  const { data: busy } = await calendar.freebusy.query({ requestBody: { timeMin: start.toISOString(), timeMax: end.toISOString(), timeZone: TZ, items: [{ id: process.env.GOOGLE_CALENDAR_ID || 'primary' }] } });
  const conflicts = busy.calendars?.[process.env.GOOGLE_CALENDAR_ID || 'primary']?.busy || [];
  const { data: own } = await db.from('bookings').select('start_at,end_at').eq('status', 'confirmed').gte('start_at', start.toISOString()).lt('start_at', end.toISOString());
  const occupied = [...conflicts, ...(own || []).map((b: { start_at:string;end_at:string }) => ({ start: b.start_at, end: b.end_at }))];
  const slots: string[] = [];
  for (const window of windows) {
    const [from, to] = window.split('-');
    const [fh, fm] = from.split(':').map(Number); const [th, tm] = to.split(':').map(Number);
    for (let minutes = fh * 60 + fm; minutes + 60 <= th * 60 + tm; minutes += 60 + Number(settings.session_buffer_minutes || 0)) {
      const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
      const slotStart = new Date(`${date}T${time}:00-03:00`); const slotEnd = new Date(slotStart.getTime() + 60 * 60000);
      if (slotStart.getTime() > Date.now() && !occupied.some(b => new Date(b.start!).getTime() < slotEnd.getTime() && new Date(b.end!).getTime() > slotStart.getTime())) slots.push(time);
    }
  }
  return NextResponse.json({ mode: 'production', slots });
}
