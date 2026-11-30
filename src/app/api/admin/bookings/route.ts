import { NextRequest, NextResponse } from 'next/server';
import { hasAdminSession, hasSameOrigin } from '@/lib/admin-auth';
import { getCalendarClient, getSupabase } from '@/lib/integrations';
import { isAllowedSlot } from '@/lib/schedule';

export async function GET(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  if (process.env.BOOKING_MODE !== 'production') return NextResponse.json({ mode: 'demo', bookings: [] });
  const { data, error } = await getSupabase().from('bookings').select('id,start_at,end_at,full_name,startup_name,email,whatsapp,format,priority_1,priority_2,challenge,status,meet_url').order('start_at');
  if (error) return NextResponse.json({ error: 'Could not load bookings.' }, { status: 500 });
  return NextResponse.json({ mode: 'production', bookings: data });
}

export async function DELETE(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  if (!hasSameOrigin(request)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  if (process.env.BOOKING_MODE !== 'production') return NextResponse.json({ error: 'Demonstração: não há eventos reais para cancelar.' }, { status: 409 });
  const { id } = await request.json().catch(() => ({}));
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Invalid id.' }, { status: 400 });
  const db = getSupabase();
  const { data, error } = await db.from('bookings').select('google_event_id').eq('id', id).single();
  if (error || !data) return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });
  const { error: updateError } = await db.from('bookings').update({ status: 'cancelled' }).eq('id', id);
  if (updateError) return NextResponse.json({ error: 'Could not cancel booking.' }, { status: 500 });
  if (data.google_event_id) {
    try { const calendar = await getCalendarClient(); await calendar.events.delete({ calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary', eventId: data.google_event_id }); }
    catch { await db.from('bookings').update({status:'confirmed'}).eq('id',id); return NextResponse.json({error:'Calendar cancellation failed; booking restored.'},{status:502}); }
  }
  return NextResponse.json({ ok: true });
}

export async function PATCH(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  if (!hasSameOrigin(request)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  if (process.env.BOOKING_MODE !== 'production') return NextResponse.json({ error: 'Demonstração: não há evento real para reagendar.' }, { status: 409 });
  const { id, date, time } = await request.json().catch(() => ({}));
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id) || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || typeof time !== 'string' || !/^\d{2}:\d{2}$/.test(time)) return NextResponse.json({ error: 'Invalid reschedule request.' }, { status: 400 });
  const start = new Date(`${date}T${time}:00-03:00`); const end = new Date(start.getTime() + 60 * 60000);
  if (!Number.isFinite(start.getTime()) || start.getTime() <= Date.now()) return NextResponse.json({ error: 'Choose a future time.' }, { status: 400 });
  const db = getSupabase();
  const { data: settings } = await db.from('mentor_settings').select('availability,availability_overrides,blocked_dates,session_buffer_minutes').limit(1).single();
  if (!settings || settings.blocked_dates?.includes(date) || !isAllowedSlot(date,time,settings.availability,settings.session_buffer_minutes,settings.availability_overrides||{})) return NextResponse.json({ error: 'This time is outside configured availability.' }, { status: 409 });
  const { data: booking, error } = await db.from('bookings').select('google_event_id,start_at,end_at').eq('id', id).eq('status','confirmed').single();
  if (error || !booking) return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });
  const calendar = await getCalendarClient();
  if (new Date(booking.start_at).getTime() !== start.getTime()) {
    const { data: conflictingBooking, error: conflictQueryError } = await db.from('bookings').select('id').eq('status','confirmed').neq('id',id).lt('start_at',end.toISOString()).gt('end_at',start.toISOString()).limit(1).maybeSingle();
    if (conflictQueryError) return NextResponse.json({ error: 'Could not verify booking conflicts.' }, { status: 500 });
    if (conflictingBooking) return NextResponse.json({ error: 'This time is already reserved.' }, { status: 409 });
    const calendarId = process.env.GOOGLE_CALENDAR_ID || 'primary';
    try {
      const { data: events } = await calendar.events.list({ calendarId, timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: 100 });
      const conflicts = (events.items || []).some(event => {
        if (event.id === booking.google_event_id || event.status === 'cancelled') return false;
        const eventStart = event.start?.dateTime ? new Date(event.start.dateTime).getTime() : event.start?.date ? new Date(`${event.start.date}T00:00:00Z`).getTime() : NaN;
        const eventEnd = event.end?.dateTime ? new Date(event.end.dateTime).getTime() : event.end?.date ? new Date(`${event.end.date}T00:00:00Z`).getTime() : NaN;
        return Number.isFinite(eventStart) && Number.isFinite(eventEnd) && eventStart < end.getTime() && eventEnd > start.getTime();
      });
      if (conflicts) return NextResponse.json({ error: 'This time is not available.' }, { status: 409 });
    } catch {
      return NextResponse.json({ error: 'Could not verify Google Calendar availability.' }, { status: 502 });
    }
  }
  const { error: updateError } = await db.from('bookings').update({ start_at: start.toISOString(), end_at: end.toISOString() }).eq('id', id);
  if (updateError) return NextResponse.json({ error: 'This time conflicts with another reservation.' }, { status: 409 });
  try {
    if (booking.google_event_id) await calendar.events.patch({ calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary', eventId: booking.google_event_id, requestBody: { start: { dateTime: start.toISOString(), timeZone: 'America/Fortaleza' }, end: { dateTime: end.toISOString(), timeZone: 'America/Fortaleza' } } });
  } catch {
    await db.from('bookings').update({ start_at: booking.start_at, end_at: booking.end_at }).eq('id', id);
    return NextResponse.json({ error: 'Calendar update failed. Contact support to reconcile this booking.' }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
