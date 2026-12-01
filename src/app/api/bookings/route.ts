import { createHash } from 'node:crypto';
import type { calendar_v3 } from 'googleapis';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { Resend } from 'resend';
import { getCalendarClient, getSupabase } from '@/lib/integrations';
import { AXES, TZ } from '@/lib/constants';
import { isAllowedSlot, isValidClockTime, isValidIsoDate } from '@/lib/schedule';
import { checkRequestRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { readJsonBody } from '@/lib/request-body';
import { hasSameOrigin } from '@/lib/admin-auth';
import { getBookingTestConfig, hasBookingTestAuthorization } from '@/lib/booking-test';
import { bookingEventId, isMissingCalendarEvent, PENDING_BOOKING_TTL_MS, reconcileAbandonedBookings } from '@/lib/booking-recovery';

const schema = z.object({
  idempotencyKey: z.string().uuid(), date: z.string().refine(isValidIsoDate), time: z.string().refine(isValidClockTime),
  format: z.enum(['online','presencial']), priority1: z.enum(AXES.map(a=>a.id) as [string,...string[]]), priority2: z.enum(AXES.map(a=>a.id) as [string,...string[]]),
  challenge: z.string().max(500).optional(), fullName: z.string().trim().min(2).max(120), startup: z.string().trim().min(2).max(120),
  email: z.string().email().max(254), whatsapp: z.string().regex(/^\+?[0-9 ()-]{10,20}$/), privacy: z.literal(true),
});

const calendarId = () => process.env.GOOGLE_CALENDAR_ID || 'primary';
const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(request: NextRequest) {
  const limited = rateLimitResponse(checkRequestRateLimit(request, 'booking', 5, 10 * 60 * 1000));
  if (limited) return limited;
  if (process.env.BOOKING_MODE !== 'production') return jsonError('Demonstração ativa: reservas reais estão desabilitadas.', 503);
  const testConfig = getBookingTestConfig();
  if (testConfig.enabled) {
    if (!testConfig.email) return jsonError('A configuração do teste está inválida.', 503);
    if (!hasSameOrigin(request) || !hasBookingTestAuthorization(request)) return jsonError('Autorize o teste no painel administrativo antes de agendar.', 403);
  }
  const bodyResult = await readJsonBody(request, 8192);
  if (!bodyResult.ok) return jsonError(bodyResult.reason === 'too-large' ? 'Requisição muito grande.' : 'Confira os dados informados.', bodyResult.reason === 'too-large' ? 413 : 400);
  const parsed = schema.safeParse(bodyResult.value);
  if (!parsed.success) return jsonError('Confira os dados informados.', 400);
  const input = parsed.data;
  if (testConfig.enabled && input.email.trim().toLowerCase() !== testConfig.email) return jsonError('Este e-mail não está autorizado para reservas de teste.', 403);
  if (input.priority1 === input.priority2) return jsonError('Selecione eixos diferentes.', 400);

  if (process.env.TURNSTILE_SECRET_KEY) {
    const rawBody = bodyResult.value as Record<string, unknown>;
    const token = typeof rawBody.turnstileToken === 'string' ? rawBody.turnstileToken : '';
    try {
      const verify = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY, response: token }) });
      if (!(await verify.json()).success) return jsonError('Falha na verificação anti-spam.', 400);
    } catch { return jsonError('Não foi possível validar a solicitação.', 503); }
  }

  const db = getSupabase();
  const start = new Date(`${input.date}T${input.time}:00-03:00`);
  const end = new Date(start.getTime() + 60 * 60000);
  if (!Number.isFinite(start.getTime()) || start.getTime() <= Date.now()) return jsonError('Horário inválido ou passado.', 400);
  const fingerprint = createHash('sha256').update(JSON.stringify({ date: input.date, time: input.time, format: input.format, priority1: input.priority1, priority2: input.priority2, challenge: input.challenge ?? '', fullName: input.fullName, startup: input.startup, email: input.email, whatsapp: input.whatsapp })).digest('hex');

  const { data: prior, error: priorError } = await db.from('bookings').select('id,status,meet_url,email_sent,request_fingerprint,created_at').eq('idempotency_key', input.idempotencyKey).maybeSingle();
  if (priorError) return jsonError('Não foi possível verificar a solicitação.', 503);
  if (prior) {
    if (prior.request_fingerprint !== fingerprint) return jsonError('Chave de solicitação já utilizada.', 409);
    if (prior.status === 'confirmed') return NextResponse.json({ id: prior.id, meetUrl: prior.meet_url || null, emailSent: Boolean(prior.email_sent) }, { status: 200 });
    if (prior.status === 'cancelled') return jsonError('A solicitação já foi cancelada.', 409);
    if (Date.now() - new Date(prior.created_at).getTime() < PENDING_BOOKING_TTL_MS) return NextResponse.json({ pending: true }, { status: 202, headers: { 'Retry-After': '3' } });
  }

  let calendar;
  try {
    calendar = await getCalendarClient();
    if (!await reconcileAbandonedBookings(db, calendar)) return jsonError('A agenda está temporariamente indisponível.', 503);
  } catch { return jsonError('A agenda está temporariamente indisponível.', 503); }
  if (prior) {
    // Confirmation may win the row lock while expiration is attempting to claim it.
    const { data: recovered, error } = await db.from('bookings').select('status,meet_url,email_sent').eq('id', prior.id).maybeSingle();
    if (error || !recovered) return jsonError('Não foi possível verificar a solicitação.', 503);
    if (recovered.status === 'confirmed') return NextResponse.json({ id: prior.id, meetUrl: recovered.meet_url || null, emailSent: Boolean(recovered.email_sent) });
    if (recovered.status === 'pending') return NextResponse.json({ pending: true }, { status: 202, headers: { 'Retry-After': '3' } });
    // Expired keys are tombstones, never reused; a new attempt needs a new key.
    return jsonError('A solicitação expirou. Consulte os horários e inicie uma nova reserva.', 409);
  }

  const { data: settings, error: settingsError } = await db.from('mentor_settings').select('availability,availability_overrides,blocked_dates,session_buffer_minutes').limit(1).single();
  if (settingsError || !settings) return jsonError('A disponibilidade está temporariamente indisponível.', 503);
  const bufferMinutes = settings.session_buffer_minutes ?? 0;
  if (settings.blocked_dates?.includes(input.date) || !isAllowedSlot(input.date, input.time, settings.availability, bufferMinutes, settings.availability_overrides || {})) return jsonError('Esse horário está fora da disponibilidade configurada.', 409);

  const { data: existing, error: existingError } = await db.from('bookings').select('id').in('status', ['pending', 'confirmed']).lt('start_at', end.toISOString()).gt('end_at', start.toISOString()).limit(1);
  if (existingError) return jsonError('Não foi possível confirmar a disponibilidade.', 503);
  if (existing?.length) return jsonError('Este horário não está mais disponível.', 409);

  let freebusy;
  try {
    freebusy = await calendar.freebusy.query({ requestBody: { timeMin: start.toISOString(), timeMax: end.toISOString(), timeZone: TZ, items: [{ id: calendarId() }] } }, { timeout: 20_000, retry: false });
  } catch { return jsonError('A agenda está temporariamente indisponível.', 503); }
  const calendarAvailability = freebusy.data.calendars?.[calendarId()];
  if (!calendarAvailability || calendarAvailability.errors?.length || !Array.isArray(calendarAvailability.busy)) return jsonError('A agenda está temporariamente indisponível.', 503);
  if (calendarAvailability.busy.length) return jsonError('Este horário não está mais disponível.', 409);

  const { data: booking, error: insertError } = await db.from('bookings').insert({ start_at: start.toISOString(), end_at: end.toISOString(), full_name: input.fullName, startup_name: input.startup, email: input.email, whatsapp: input.whatsapp, format: input.format, priority_1: input.priority1, priority_2: input.priority2, challenge: input.challenge, consent_at: new Date().toISOString(), consent_version: '1.0', idempotency_key: input.idempotencyKey, request_fingerprint: fingerprint, status: 'pending' }).select('id').single();
  if (insertError || !booking) {
    if (insertError?.code === '23P01') return jsonError('Este horário foi reservado por outra pessoa.', 409);
    if (insertError?.code === '23505') return jsonError('Esta solicitação já está sendo processada.', 409);
    return jsonError('Não foi possível iniciar a reserva.', 503);
  }
  const bookingId = booking.id;

  const eventId = bookingEventId(input.idempotencyKey);
  const axis1 = AXES.find(a => a.id === input.priority1)!.title;
  const axis2 = AXES.find(a => a.id === input.priority2)!.title;
  let eventData: calendar_v3.Schema$Event | null = null;
  try {
    try { eventData = (await calendar.events.get({ calendarId: calendarId(), eventId }, { timeout: 20_000, retry: false })).data; }
    catch (error) {
      if (!isMissingCalendarEvent(error)) throw error;
    }
    if (!eventData) {
      try {
        eventData = (await calendar.events.insert({ calendarId: calendarId(), conferenceDataVersion: input.format === 'online' ? 1 : 0, requestBody: { id: eventId, summary: `Mentoria Metro — ${input.startup}`, description: [`Responsável: ${input.fullName}`, `Startup: ${input.startup}`, `E-mail: ${input.email}`, `WhatsApp: ${input.whatsapp}`, `Eixo de prioridade 1: ${axis1}`, `Eixo de prioridade 2: ${axis2}`, `Desafio: ${input.challenge || 'Não informado'}`, `Formato: ${input.format}`].join('\n'), start: { dateTime: start.toISOString(), timeZone: TZ }, end: { dateTime: end.toISOString(), timeZone: TZ }, attendees: [{ email: input.email }], ...(input.format === 'online' ? { conferenceData: { createRequest: { requestId: input.idempotencyKey } } } : {}) } }, { timeout: 20_000, retry: false })).data;
      } catch {
        eventData = (await calendar.events.get({ calendarId: calendarId(), eventId }, { timeout: 20_000, retry: false })).data;
      }
    }
  } catch (error) {
    console.error('Booking calendar provisioning failed', error instanceof Error ? error.name : 'unknown');
    return jsonError('A agenda está temporariamente indisponível. Tente novamente com a mesma solicitação.', 503);
  }
  if (!eventData?.id) return jsonError('A agenda está temporariamente indisponível.', 503);

  const { data: confirmed, error: confirmError } = await db.from('bookings').update({ status: 'confirmed', google_event_id: eventData.id, meet_url: eventData.hangoutLink || null }).eq('id', bookingId).eq('status', 'pending').select('id').maybeSingle();
  if (confirmError || !confirmed) {
    const { data: state } = await db.from('bookings').select('status,meet_url,email_sent').eq('id', bookingId).maybeSingle();
    if (state?.status === 'confirmed') return NextResponse.json({ id: bookingId, meetUrl: state.meet_url || null, emailSent: Boolean(state.email_sent) }, { status: 200 });
    if (state?.status === 'cancelled' || confirmError?.code === '23P01') {
      // Retain the row and cleanup marker until any late provider writes can be reconciled.
      await db.from('bookings').update({ status: 'cancelled', pending_cleanup_required: true }).eq('id', bookingId).eq('status', 'pending');
      try { await calendar.events.delete({ calendarId: calendarId(), eventId }, { timeout: 20_000, retry: false }); }
      catch { /* The persistent tombstone retries cleanup on subsequent requests. */ }
      return jsonError('A solicitação expirou ou o horário já foi reservado. Inicie uma nova reserva.', 409);
    }
    console.error('Booking confirmation failed', confirmError?.code || 'unknown');
    return jsonError('A reserva está sendo finalizada. Tente novamente com a mesma solicitação.', 503);
  }

  let emailSent = false;
  const from = process.env.RESEND_FROM;
  const apiKey = process.env.RESEND_API_KEY;
  if (from && apiKey) {
    try {
      const mail = await new Resend(apiKey).emails.send({ from, to: [input.email, process.env.MENTOR_EMAIL].filter((value): value is string => Boolean(value)), subject: 'Sua mentoria está confirmada', text: `Olá ${input.fullName}, sua mentoria com Humberto Mascarenhas está confirmada para ${start.toLocaleString('pt-BR', { timeZone: TZ })}.${eventData.hangoutLink ? ` Acessar Google Meet: ${eventData.hangoutLink}` : ''}` });
      emailSent = !mail.error;
    } catch (error) { console.error('Booking email delivery failed', error instanceof Error ? error.name : 'unknown'); }
    if (emailSent) await db.from('bookings').update({ email_sent: true }).eq('id', bookingId);
  }
  return NextResponse.json({ id: bookingId, meetUrl: eventData.hangoutLink || null, emailSent }, { status: 201 });
}
