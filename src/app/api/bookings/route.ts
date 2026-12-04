import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { sendBookingEmail } from '@/lib/booking-email';
import { invalidateMonthlyAvailabilityCache } from '@/lib/monthly-availability-cache';
import { getCalendarClient, getSupabase } from '@/lib/integrations';
import { AXES, TZ } from '@/lib/constants';
import { isAllowedSlot, isValidClockTime, isValidIsoDate } from '@/lib/schedule';
import { checkRequestRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { readJsonBody } from '@/lib/request-body';
import { hasSameOrigin } from '@/lib/admin-auth';
import { getBookingTestConfig, hasBookingTestAuthorization } from '@/lib/booking-test';
import { reconcileAbandonedBookings } from '@/lib/booking-recovery';
import { brazilianMobileSchema, emailSchema, fullNameSchema, startupNameSchema } from '@/lib/contact-validation';
import { sweepBookingLifecycle } from '@/lib/booking-approval';

const schema = z.object({
  idempotencyKey: z.string().uuid(), date: z.string().refine(isValidIsoDate), time: z.string().refine(isValidClockTime),
  format: z.enum(['online','presencial']), priority1: z.enum(AXES.map(a=>a.id) as [string,...string[]]), priority2: z.enum(AXES.map(a=>a.id) as [string,...string[]]),
  challenge: z.string().trim().max(500).optional(), fullName: fullNameSchema, startup: startupNameSchema,
  email: emailSchema, whatsapp: brazilianMobileSchema.optional().or(z.literal('')), privacy: z.literal(true),
});

const calendarId = () => process.env.GOOGLE_CALENDAR_ID || 'primary';
const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });
const approvalTtlHours = () => {
  const configured = Number(process.env.BOOKING_APPROVAL_TTL_HOURS || '48');
  return Number.isFinite(configured) ? Math.min(168, Math.max(1, Math.floor(configured))) : 48;
};

export async function POST(request: NextRequest) {
  const limited = rateLimitResponse(checkRequestRateLimit(request, 'booking', 5, 10 * 60 * 1000));
  if (limited) return limited;
  if (process.env.BOOKING_MODE !== 'production') return jsonError('Demonstração ativa: solicitações reais estão desabilitadas.', 503);
  const testConfig = getBookingTestConfig();
  if (testConfig.enabled) {
    if (!testConfig.email) return jsonError('A configuração do teste está inválida.', 503);
    if (!hasSameOrigin(request) || !hasBookingTestAuthorization(request)) return jsonError('Autorize o teste no painel administrativo antes de solicitar.', 403);
  }
  const bodyResult = await readJsonBody(request, 8192);
  if (!bodyResult.ok) return jsonError(bodyResult.reason === 'too-large' ? 'Requisição muito grande.' : 'Confira os dados informados.', bodyResult.reason === 'too-large' ? 413 : 400);
  const parsed = schema.safeParse(bodyResult.value);
  if (!parsed.success) return jsonError(parsed.error.issues[0]?.message || 'Confira os dados informados.', 400);
  const input = parsed.data;
  if (testConfig.enabled && input.email !== testConfig.email) return jsonError('Este e-mail não está autorizado para solicitações de teste.', 403);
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
  if (!await sweepBookingLifecycle(db)) return jsonError('A agenda está temporariamente indisponível.', 503);
  const start = new Date(`${input.date}T${input.time}:00-03:00`);
  const end = new Date(start.getTime() + 60 * 60000);
  if (!Number.isFinite(start.getTime()) || start.getTime() <= Date.now()) return jsonError('Horário inválido ou passado.', 400);
  const fingerprint = createHash('sha256').update(JSON.stringify({ ...input, whatsapp: input.whatsapp || '' })).digest('hex');
  const { data: prior, error: priorError } = await db.from('bookings').select('id,status,approval_status,meet_url,request_fingerprint,approval_expires_at,request_email_accepted,created_at').eq('idempotency_key', input.idempotencyKey).maybeSingle();
  if (priorError) return jsonError('Não foi possível verificar a solicitação.', 503);
  if (prior) {
    if (prior.request_fingerprint !== fingerprint) return jsonError('Chave de solicitação já utilizada.', 409);
    if (prior.approval_status === 'awaiting_approval') {
      let delivery = { participant: prior.request_email_accepted === true, mentor: prior.request_email_accepted === true };
      if (!prior.request_email_accepted) {
        delivery = await sendBookingEmail({ kind: 'requested', bookingId: prior.id, operationId: input.idempotencyKey, fullName: input.fullName, startup: input.startup, email: input.email, whatsapp: input.whatsapp || undefined, format: input.format, startsAt: start.toISOString(), endsAt: end.toISOString(), priority1: AXES.find(axis=>axis.id===input.priority1)?.title, priority2: AXES.find(axis=>axis.id===input.priority2)?.title, challenge: input.challenge });
        if (delivery.participant && delivery.mentor) await db.from('bookings').update({ request_email_accepted: true }).eq('id', prior.id).eq('approval_status', 'awaiting_approval');
      }
      return NextResponse.json({ id: prior.id, approvalStatus: 'awaiting_approval', expiresAt: prior.approval_expires_at, emailAccepted: delivery.participant && delivery.mentor, delivery }, { status: 202 });
    }
    if (prior.approval_status === 'approved') return NextResponse.json({ id: prior.id, approvalStatus: 'approved', meetUrl: prior.meet_url || null }, { status: 200 });
    return jsonError('Esta solicitação já foi encerrada. Inicie uma nova solicitação.', 409);
  }

  let calendar;
  try {
    calendar = await getCalendarClient();
    if (!await reconcileAbandonedBookings(db, calendar)) return jsonError('A agenda está temporariamente indisponível.', 503);
  } catch { return jsonError('A agenda está temporariamente indisponível.', 503); }
  const { data: settings, error: settingsError } = await db.from('mentor_settings').select('availability,availability_overrides,blocked_dates,session_buffer_minutes,presencial_address').limit(1).single();
  if (settingsError || !settings) return jsonError('A disponibilidade está temporariamente indisponível.', 503);
  if (input.format === 'presencial' && !(settings.presencial_address || process.env.PRESENCIAL_ADDRESS || '').trim()) return jsonError('O local presencial ainda não está configurado. Escolha Online ou entre em contato com o mentor.', 409);
  const bufferMinutes = settings.session_buffer_minutes ?? 0;
  if (settings.blocked_dates?.includes(input.date) || !isAllowedSlot(input.date, input.time, settings.availability, bufferMinutes, settings.availability_overrides || {})) return jsonError('Esse horário está fora da disponibilidade configurada.', 409);
  const { data: existing, error: existingError } = await db.from('bookings').select('id').in('status', ['pending', 'confirmed']).lt('start_at', end.toISOString()).gt('end_at', start.toISOString()).limit(1);
  if (existingError) return jsonError('Não foi possível confirmar a disponibilidade.', 503);
  if (existing?.length) return jsonError('Este horário não está mais disponível.', 409);

  try {
    const freebusy = await calendar.freebusy.query({ requestBody: { timeMin: start.toISOString(), timeMax: end.toISOString(), timeZone: TZ, items: [{ id: calendarId() }] } }, { timeout: 20_000, retry: false });
    const availability = freebusy.data.calendars?.[calendarId()];
    if (!availability || availability.errors?.length || !Array.isArray(availability.busy)) return jsonError('A agenda está temporariamente indisponível.', 503);
    if (availability.busy.length) return jsonError('Este horário não está mais disponível.', 409);
  } catch { return jsonError('A agenda está temporariamente indisponível.', 503); }

  const configuredExpiry = new Date(Date.now() + approvalTtlHours() * 60 * 60_000);
  const approvalExpiresAt = new Date(Math.min(configuredExpiry.getTime(), start.getTime()));
  const { data: booking, error: insertError } = await db.from('bookings').insert({
    start_at: start.toISOString(), end_at: end.toISOString(), full_name: input.fullName, startup_name: input.startup,
    email: input.email, whatsapp: input.whatsapp || '', format: input.format, priority_1: input.priority1, priority_2: input.priority2,
    challenge: input.challenge || null, consent_at: new Date().toISOString(), consent_version: '2.0',
    idempotency_key: input.idempotencyKey, request_fingerprint: fingerprint, status: 'pending',
    approval_status: 'awaiting_approval', provisioning_status: 'not_started', approval_expires_at: approvalExpiresAt.toISOString(),
  }).select('id').single();
  if (insertError || !booking) {
    if (insertError?.code === '23P01') return jsonError('Este horário foi solicitado por outra pessoa.', 409);
    if (insertError?.code === '23505') return jsonError('Esta solicitação já está sendo processada.', 409);
    return jsonError('Não foi possível enviar a solicitação.', 503);
  }
  invalidateMonthlyAvailabilityCache();

  const delivery = await sendBookingEmail({
    kind: 'requested', bookingId: booking.id, operationId: input.idempotencyKey, fullName: input.fullName,
    startup: input.startup, email: input.email, whatsapp: input.whatsapp || undefined, format: input.format, startsAt: start.toISOString(), endsAt: end.toISOString(),
    priority1: AXES.find(axis => axis.id === input.priority1)?.title, priority2: AXES.find(axis => axis.id === input.priority2)?.title, challenge: input.challenge,
    presencialAddress: input.format === 'presencial' ? settings.presencial_address || process.env.PRESENCIAL_ADDRESS : undefined,
  });
  const emailAccepted = delivery.participant && delivery.mentor;
  if (emailAccepted) {
    try { await db.from('bookings').update({ request_email_accepted: true }).eq('id', booking.id).eq('approval_status', 'awaiting_approval'); }
    catch { /* Email acceptance bookkeeping cannot undo the stored request. */ }
  }
  return NextResponse.json({ id: booking.id, approvalStatus: 'awaiting_approval', expiresAt: approvalExpiresAt.toISOString(), emailAccepted, delivery }, { status: 201 });
}
