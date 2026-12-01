import { NextRequest, NextResponse } from 'next/server';
import type { calendar_v3 } from 'googleapis';
import { randomUUID } from 'node:crypto';
import { hasAdminSession, hasSameOrigin } from '@/lib/admin-auth';
import { getCalendarClient, getSupabase } from '@/lib/integrations';
import { isAllowedSlot, isValidClockTime, isValidIsoDate } from '@/lib/schedule';
import { readJsonBody } from '@/lib/request-body';
import { sendBookingEmail } from '@/lib/booking-email';
import { bookingEventId, isMissingCalendarEvent, reconcileAbandonedBookings } from '@/lib/booking-recovery';
import { invalidateMonthlyAvailabilityCache } from '@/lib/monthly-availability-cache';
import { checkRequestRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { AXES, TZ } from '@/lib/constants';
import { retryExpiredBookingNotices, sweepBookingLifecycle } from '@/lib/booking-approval';

const notificationFields = 'google_event_id,idempotency_key,start_at,end_at,status,approval_status,provisioning_status,approval_expires_at,decision_note,full_name,startup_name,email,whatsapp,format,priority_1,priority_2,challenge,meet_url,created_at,request_email_accepted,decision_email_accepted,expiration_email_accepted';
const notificationWarning = 'A alteração foi concluída, mas o Resend não aceitou todos os e-mails. Confira o status no painel do Resend antes de reenviar a comunicação.';
const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });
const validId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);


export async function GET(request: NextRequest) {
  if (!hasAdminSession(request)) return jsonError('Unauthorized.', 401);
  const db = getSupabase();
  if (process.env.BOOKING_MODE !== 'production') return NextResponse.json({ mode: 'demo', bookings: [] });
  if (!await sweepBookingLifecycle(db)) return jsonError('Could not refresh expired requests.', 503);
  await retryExpiredBookingNotices(db);
  try { const calendar = await getCalendarClient(); await reconcileAbandonedBookings(db, calendar); } catch { /* Cleanup remains retryable from the availability route. */ }
  const { data, error } = await db.from('bookings').select(notificationFields).order('start_at');
  if (error) return jsonError('Could not load bookings.', 500);
  return NextResponse.json({ mode: 'production', bookings: data });
}

export async function POST(request: NextRequest) {
  if (!hasAdminSession(request)) return jsonError('Unauthorized.', 401);
  if (!hasSameOrigin(request)) return jsonError('Forbidden.', 403);
  const limited = rateLimitResponse(checkRequestRateLimit(request, 'admin-bookings', 30, 10 * 60 * 1000));
  if (limited) return limited;
  if (process.env.BOOKING_MODE !== 'production') return jsonError('Demonstração: decisões não são gravadas no servidor.', 409);
  const bodyResult = await readJsonBody(request, 2048);
  if (!bodyResult.ok) return jsonError('Invalid request.', bodyResult.reason === 'too-large' ? 413 : 400);
  const body = bodyResult.value && typeof bodyResult.value === 'object' ? bodyResult.value as Record<string, unknown> : {};
  const { id, action } = body;
  const decisionNote = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!validId(id) || (action !== 'approve' && action !== 'reject') || decisionNote.length > 1000) return jsonError('Invalid decision request.', 400);
  const db = getSupabase();
  const { data: booking, error: loadError } = await db.from('bookings').select(notificationFields).eq('id', id).maybeSingle();
  if (loadError || !booking) return jsonError('Booking request not found.', 404);
  if (booking.approval_status !== 'awaiting_approval' || booking.status !== 'pending') return jsonError('This request has already been handled.', 409);
  if (new Date(booking.start_at).getTime() <= Date.now() || new Date(booking.approval_expires_at).getTime() <= Date.now()) return jsonError('This request has expired.', 409);

  if (action === 'reject') {
    const { data: rejected, error } = await db.rpc('decide_booking_request', { p_booking_id: id, p_decision: 'rejected', p_note: decisionNote || null });
    if (error) return jsonError('Could not reject this request.', 503);
    const row = Array.isArray(rejected) ? rejected[0] : rejected;
    if (!row) return jsonError('This request is being processed or has already changed.', 409);
    invalidateMonthlyAvailabilityCache();
    const delivery = await sendBookingEmail({ kind: 'rejected', bookingId: id, operationId: `rejected-${id}`, fullName: booking.full_name, startup: booking.startup_name, email: booking.email, format: booking.format, startsAt: booking.start_at, endsAt: booking.end_at, priority1: AXES.find(axis => axis.id === booking.priority_1)?.title, priority2: AXES.find(axis => axis.id === booking.priority_2)?.title, decisionNote: decisionNote || null });
    const emailAccepted = delivery.participant && delivery.mentor;
    if (emailAccepted) await db.from('bookings').update({ decision_email_accepted: true }).eq('id', id).eq('approval_status', 'rejected');
    return NextResponse.json({ ok: true, approvalStatus: 'rejected', emailAccepted, delivery, ...(emailAccepted ? {} : { warning: notificationWarning }) });
  }

  const operationId = randomUUID();
  const { data: claimed, error: claimError } = await db.rpc('claim_booking_approval', { p_booking_id: id, p_operation_id: operationId, p_lease_seconds: 120 });
  const claimedRow = Array.isArray(claimed) ? claimed[0] : claimed;
  if (claimError) return jsonError('Could not claim this request for approval.', 503);
  if (!claimedRow) return jsonError('This request is expired, being processed, or already handled.', 409);

  let eventId: string | null = null;
  let calendar: Awaited<ReturnType<typeof getCalendarClient>> | null = null;
  try {
    calendar = await getCalendarClient();
    const { data: settings, error: settingsError } = await db.from('mentor_settings').select('availability,availability_overrides,blocked_dates,session_buffer_minutes').limit(1).single();
    const date = new Date(booking.start_at).toLocaleDateString('en-CA', { timeZone: TZ });
    const time = new Date(booking.start_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
    if (settingsError || !settings || !isValidIsoDate(date) || !isValidClockTime(time) || settings.blocked_dates?.includes(date) || !isAllowedSlot(date, time, settings.availability, settings.session_buffer_minutes ?? 0, settings.availability_overrides || {})) throw new Error('Availability no longer permits this request.');
    const { data: conflict, error: conflictError } = await db.from('bookings').select('id').neq('id', id).in('status', ['pending','confirmed']).lt('start_at', booking.end_at).gt('end_at', booking.start_at).limit(1).maybeSingle();
    if (conflictError || conflict) throw new Error('The requested time is no longer available.');
    if (!booking.idempotency_key) throw new Error('Could not verify request identity.');
    const calendarId = process.env.GOOGLE_CALENDAR_ID || 'primary';
    eventId = bookingEventId(booking.idempotency_key);
    let event: calendar_v3.Schema$Event | null = null;
    try { event = (await calendar.events.get({ calendarId, eventId }, { timeout: 20_000, retry: false })).data; }
    catch (error) { if (!isMissingCalendarEvent(error)) throw error; }
    const freebusy = await calendar.freebusy.query({ requestBody: { timeMin: booking.start_at, timeMax: booking.end_at, timeZone: TZ, items: [{ id: calendarId }] } }, { timeout: 20_000, retry: false });
    const calendarAvailability = freebusy.data.calendars?.[calendarId];
    if (!calendarAvailability || calendarAvailability.errors?.length || !Array.isArray(calendarAvailability.busy)) throw new Error('Could not verify Google Calendar availability.');
    if (!event && calendarAvailability.busy.length) throw new Error('This time now conflicts with another Calendar event.');
    const { data: events } = await calendar.events.list({ calendarId, timeMin: booking.start_at, timeMax: booking.end_at, singleEvents: true, orderBy: 'startTime', maxResults: 100 }, { timeout: 20_000, retry: false });
    if (!Array.isArray(events.items) || events.nextPageToken) throw new Error('Could not safely verify Calendar conflicts.');
    const conflicts = events.items.some(calendarEvent => {
      if (calendarEvent.id === eventId || calendarEvent.status === 'cancelled') return false;
      const eventStart = calendarEvent.start?.dateTime ? new Date(calendarEvent.start.dateTime).getTime() : calendarEvent.start?.date ? new Date(`${calendarEvent.start.date}T00:00:00Z`).getTime() : NaN;
      const eventEnd = calendarEvent.end?.dateTime ? new Date(calendarEvent.end.dateTime).getTime() : calendarEvent.end?.date ? new Date(`${calendarEvent.end.date}T00:00:00Z`).getTime() : NaN;
      return Number.isFinite(eventStart) && Number.isFinite(eventEnd) && eventStart < new Date(booking.end_at).getTime() && eventEnd > new Date(booking.start_at).getTime();
    });
    if (conflicts) throw new Error('This time now conflicts with another Calendar event.');
    if (!event) {
      const axis1 = AXES.find(axis => axis.id === booking.priority_1)?.title || booking.priority_1;
      const axis2 = AXES.find(axis => axis.id === booking.priority_2)?.title || booking.priority_2;
      event = (await calendar.events.insert({ calendarId, conferenceDataVersion: booking.format === 'online' ? 1 : 0, sendUpdates: 'all', requestBody: {
        id: eventId, summary: `Mentoria Metro — ${booking.startup_name}`,
        description: [`Responsável: ${booking.full_name}`, `Startup: ${booking.startup_name}`, `E-mail: ${booking.email}`, `WhatsApp: ${booking.whatsapp}`, `Eixo principal: ${axis1}`, `Eixo complementar: ${axis2}`, `Desafio: ${booking.challenge || 'Não informado'}`, `Formato: ${booking.format}`].join('\n'),
        start: { dateTime: booking.start_at, timeZone: TZ }, end: { dateTime: booking.end_at, timeZone: TZ }, attendees: [{ email: booking.email }],
        ...(booking.format === 'online' ? { conferenceData: { createRequest: { requestId: booking.idempotency_key } } } : {}),
      } }, { timeout: 20_000, retry: false })).data;
    }
    if (!event.id) throw new Error('Google Calendar did not return an event id.');
    eventId = event.id;
    const meetUrl = event.hangoutLink || event.conferenceData?.entryPoints?.find(point => point.entryPointType === 'video')?.uri || null;
    const { data: finalized, error: finalizeError } = await db.rpc('finish_booking_approval', { p_booking_id: id, p_operation_id: operationId, p_google_event_id: eventId, p_meet_url: meetUrl });
    if (finalizeError || finalized !== true) {
      try { await calendar.events.delete({ calendarId, eventId, sendUpdates: 'all' }, { timeout: 20_000, retry: false }); } catch { /* The deterministic event id remains available for cleanup/reconciliation. */ }
      await db.from('bookings').update({ pending_cleanup_required: true }).eq('id', id).eq('status', 'cancelled');
      await db.rpc('release_booking_approval', { p_booking_id: id, p_operation_id: operationId, p_failed: false });
      invalidateMonthlyAvailabilityCache();
      return jsonError('A aprovação não foi concluída no banco. O evento foi reconciliado e a solicitação continua aguardando análise, se ainda válida.', 503);
    }
    invalidateMonthlyAvailabilityCache();
    const delivery = await sendBookingEmail({ kind: 'approved', bookingId: id, operationId: `approved-${id}`, fullName: booking.full_name, startup: booking.startup_name, email: booking.email, format: booking.format, startsAt: booking.start_at, endsAt: booking.end_at, meetUrl, priority1: AXES.find(axis => axis.id === booking.priority_1)?.title, priority2: AXES.find(axis => axis.id === booking.priority_2)?.title });
    const emailAccepted = delivery.participant && delivery.mentor;
    if (emailAccepted) await db.from('bookings').update({ decision_email_accepted: true, email_sent: true }).eq('id', id).eq('approval_status', 'approved');
    return NextResponse.json({ ok: true, approvalStatus: 'approved', meetUrl, emailAccepted, delivery, ...(emailAccepted ? {} : { warning: notificationWarning }) });
  } catch (error) {
    await db.rpc('release_booking_approval', { p_booking_id: id, p_operation_id: operationId, p_failed: true });
    const eventIdToDelete = eventId;
    if (eventIdToDelete && calendar) {
      try { await calendar.events.delete({ calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary', eventId: eventIdToDelete, sendUpdates: 'all' }, { timeout: 20_000, retry: false }); }
      catch { await db.from('bookings').update({ pending_cleanup_required: true }).eq('id', id).eq('status', 'cancelled'); }
    }
    invalidateMonthlyAvailabilityCache();
    const message = error instanceof Error ? error.message : 'Could not complete approval.';
    const status = /availability|conflict|no longer available|expired/i.test(message) ? 409 : 503;
    return jsonError(status === 409 ? 'O horário deixou de estar disponível. A solicitação continua aguardando decisão.' : 'Não foi possível criar o evento e aprovar a mentoria. A solicitação continua pendente; tente novamente após verificar a integração.', status);
  }
}

export async function DELETE(request: NextRequest) {
  if (!hasAdminSession(request)) return jsonError('Unauthorized.', 401);
  if (!hasSameOrigin(request)) return jsonError('Forbidden.', 403);
  const limited = rateLimitResponse(checkRequestRateLimit(request, 'admin-bookings', 30, 10 * 60 * 1000));
  if (limited) return limited;
  if (process.env.BOOKING_MODE !== 'production') return jsonError('Demonstração: não há eventos reais para cancelar.', 409);
  const bodyResult = await readJsonBody(request, 2048);
  if (!bodyResult.ok) return jsonError('Invalid request.', bodyResult.reason === 'too-large' ? 413 : 400);
  const { id } = bodyResult.value && typeof bodyResult.value === 'object' ? bodyResult.value as Record<string, unknown> : {};
  if (!validId(id)) return jsonError('Invalid id.', 400);
  const db = getSupabase();
  const { data, error } = await db.from('bookings').select(notificationFields).eq('id', id).single();
  if (error || !data) return jsonError('Booking not found.', 404);
  if (data.status === 'cancelled') return NextResponse.json({ ok: true, unchanged: true });
  const { data: cancelled, error: updateError } = await db.from('bookings').update({ status: 'cancelled', approval_status: 'cancelled' }).eq('id', id).eq('status', 'confirmed').eq('approval_status', 'approved').eq('start_at', data.start_at).eq('end_at', data.end_at).select('id').maybeSingle();
  if (updateError) return jsonError('Could not cancel booking.', 500);
  if (!cancelled) return jsonError('Booking is already being changed.', 409);
  invalidateMonthlyAvailabilityCache();
  if (data.google_event_id) {
    try {
      const calendar = await getCalendarClient();
      try { await calendar.events.delete({ calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary', eventId: data.google_event_id, sendUpdates: 'all' }, { timeout: 20_000, retry: false }); }
      catch (error) { if (!isMissingCalendarEvent(error)) throw error; }
    } catch {
      await db.from('bookings').update({ status: 'confirmed', approval_status: 'approved' }).eq('id', id).eq('status', 'cancelled').eq('approval_status', 'cancelled').eq('start_at', data.start_at).eq('end_at', data.end_at);
      invalidateMonthlyAvailabilityCache();
      return NextResponse.json({error:'Calendar cancellation failed. Verify the booking before trying again.'},{status:502});
    }
  }
  const delivery = await sendBookingEmail({ kind: 'cancelled', bookingId: id, operationId: randomUUID(), fullName: data.full_name, startup: data.startup_name, email: data.email, format: data.format, startsAt: data.start_at, endsAt: data.end_at });
  const emailAccepted = delivery.participant && delivery.mentor;
  return NextResponse.json({ ok: true, emailAccepted, delivery, ...(emailAccepted ? {} : { warning: notificationWarning }) });
}

export async function PATCH(request: NextRequest) {
  if (!hasAdminSession(request)) return jsonError('Unauthorized.', 401);
  if (!hasSameOrigin(request)) return jsonError('Forbidden.', 403);
  const limited = rateLimitResponse(checkRequestRateLimit(request, 'admin-bookings', 30, 10 * 60 * 1000));
  if (limited) return limited;
  if (process.env.BOOKING_MODE !== 'production') return jsonError('Demonstração: não há evento real para reagendar.', 409);
  const bodyResult = await readJsonBody(request, 2048);
  if (!bodyResult.ok) return jsonError('Invalid reschedule request.', bodyResult.reason === 'too-large' ? 413 : 400);
  const { id, date, time } = bodyResult.value && typeof bodyResult.value === 'object' ? bodyResult.value as Record<string, unknown> : {};
  if (!validId(id) || typeof date !== 'string' || !isValidIsoDate(date) || typeof time !== 'string' || !isValidClockTime(time)) return jsonError('Invalid reschedule request.', 400);
  const start = new Date(`${date}T${time}:00-03:00`); const end = new Date(start.getTime() + 60 * 60000);
  if (!Number.isFinite(start.getTime()) || start.getTime() <= Date.now()) return jsonError('Choose a future time.', 400);
  const db = getSupabase();
  const { data: booking, error } = await db.from('bookings').select(notificationFields).eq('id', id).eq('status','confirmed').eq('approval_status','approved').single();
  if (error || !booking) return jsonError('Booking not found.', 404);
  if (new Date(booking.start_at).getTime() === start.getTime() && new Date(booking.end_at).getTime() === end.getTime()) return NextResponse.json({ ok: true, unchanged: true });
  const { data: settings, error: settingsError } = await db.from('mentor_settings').select('availability,availability_overrides,blocked_dates,session_buffer_minutes').limit(1).single();
  if (settingsError || !settings) return jsonError('Availability temporarily unavailable.', 503);
  if (settings.blocked_dates?.includes(date) || !isAllowedSlot(date,time,settings.availability,settings.session_buffer_minutes,settings.availability_overrides||{})) return jsonError('This time is outside configured availability.', 409);
  let calendar;
  try { calendar = await getCalendarClient(); }
  catch { return jsonError('Google Calendar unavailable.', 503); }
  if (new Date(booking.start_at).getTime() !== start.getTime()) {
    const { data: conflictingBooking, error: conflictQueryError } = await db.from('bookings').select('id').in('status',['pending', 'confirmed']).neq('id',id).lt('start_at',end.toISOString()).gt('end_at',start.toISOString()).limit(1).maybeSingle();
    if (conflictQueryError) return jsonError('Could not verify booking conflicts.', 500);
    if (conflictingBooking) return jsonError('This time is already reserved.', 409);
    const calendarId = process.env.GOOGLE_CALENDAR_ID || 'primary';
    try {
      const { data: events } = await calendar.events.list({ calendarId, timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: 100 }, { timeout: 20_000, retry: false });
      if (!Array.isArray(events.items) || events.nextPageToken) return jsonError('Could not safely verify Calendar conflicts.', 503);
      const conflicts = events.items.some(event => {
        if (event.id === booking.google_event_id || event.status === 'cancelled') return false;
        const eventStart = event.start?.dateTime ? new Date(event.start.dateTime).getTime() : event.start?.date ? new Date(`${event.start.date}T00:00:00Z`).getTime() : NaN;
        const eventEnd = event.end?.dateTime ? new Date(event.end.dateTime).getTime() : event.end?.date ? new Date(`${event.end.date}T00:00:00Z`).getTime() : NaN;
        return Number.isFinite(eventStart) && Number.isFinite(eventEnd) && eventStart < end.getTime() && eventEnd > start.getTime();
      });
      if (conflicts) return jsonError('This time is not available.', 409);
    } catch { return jsonError('Could not verify Google Calendar availability.', 502); }
  }
  const { data: changed, error: updateError } = await db.from('bookings').update({ start_at: start.toISOString(), end_at: end.toISOString() }).eq('id', id).eq('status', 'confirmed').eq('approval_status','approved').eq('start_at', booking.start_at).eq('end_at', booking.end_at).select('id').maybeSingle();
  if (updateError) return jsonError('This time conflicts with another reservation.', updateError.code === '23P01' ? 409 : 503);
  if (!changed) return jsonError('Booking is already being changed.', 409);
  invalidateMonthlyAvailabilityCache();
  let meetUrl = booking.meet_url || null;
  try {
    if (booking.google_event_id) {
      const { data: event } = await calendar.events.patch({ calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary', eventId: booking.google_event_id, sendUpdates: 'all', conferenceDataVersion: 1, requestBody: { start: { dateTime: start.toISOString(), timeZone: TZ }, end: { dateTime: end.toISOString(), timeZone: TZ } } }, { timeout: 20_000, retry: false });
      meetUrl = event.hangoutLink || event.conferenceData?.entryPoints?.find(point => point.entryPointType === 'video')?.uri || meetUrl;
    }
  } catch {
    await db.from('bookings').update({ start_at: booking.start_at, end_at: booking.end_at }).eq('id', id).eq('status', 'confirmed').eq('start_at', start.toISOString()).eq('end_at', end.toISOString());
    invalidateMonthlyAvailabilityCache();
    return NextResponse.json({ error: 'Calendar update failed. Contact support to reconcile this booking.' }, { status: 502 });
  }
  let linkSaved = true;
  if (meetUrl !== booking.meet_url) {
    try { const { error: linkError } = await db.from('bookings').update({ meet_url: meetUrl }).eq('id', id).eq('status', 'confirmed').eq('start_at', start.toISOString()); linkSaved = !linkError; }
    catch { linkSaved = false; }
  }
  const delivery = await sendBookingEmail({ kind: 'rescheduled', bookingId: id, operationId: randomUUID(), fullName: booking.full_name, startup: booking.startup_name, email: booking.email, format: booking.format, startsAt: start.toISOString(), endsAt: end.toISOString(), previousStartsAt: booking.start_at, previousEndsAt: booking.end_at, meetUrl });
  const emailAccepted = delivery.participant && delivery.mentor;
  const warnings = [...(emailAccepted ? [] : [notificationWarning]), ...(linkSaved ? [] : ['O evento foi reagendado, mas o novo link do Meet não pôde ser salvo no banco. Confira a reserva no Google Calendar.'])];
  return NextResponse.json({ ok: true, emailAccepted, delivery, meetUrl, ...(warnings.length ? { warning: warnings.join(' ') } : {}) });
}
