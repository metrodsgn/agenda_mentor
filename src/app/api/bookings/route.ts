import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { Resend } from 'resend';
import { getCalendarClient, getSupabase } from '@/lib/integrations';
import { AXES, TZ } from '@/lib/constants';
import { isAllowedSlot } from '@/lib/schedule';

const schema = z.object({
  idempotencyKey: z.string().uuid(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), time: z.string().regex(/^\d{2}:\d{2}$/),
  format: z.enum(['online','presencial']), priority1: z.enum(AXES.map(a=>a.id) as [string,...string[]]), priority2: z.enum(AXES.map(a=>a.id) as [string,...string[]]),
  challenge: z.string().max(500).optional(), fullName: z.string().trim().min(2).max(120), startup: z.string().trim().min(2).max(120),
  email: z.string().email().max(254), whatsapp: z.string().regex(/^\+?[0-9 ()-]{10,20}$/), privacy: z.literal(true),
});

export async function POST(request: NextRequest) {
  if (process.env.BOOKING_MODE !== 'production') return NextResponse.json({ error: 'Demonstração ativa: reservas reais estão desabilitadas.' }, { status: 503 });
  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Confira os dados informados.' }, { status: 400 });
  const input = parsed.data;
  if (input.priority1 === input.priority2) return NextResponse.json({ error: 'Selecione eixos diferentes.' }, { status: 400 });
  if (process.env.TURNSTILE_SECRET_KEY) {
    const token = typeof body.turnstileToken === 'string' ? body.turnstileToken : '';
    const verify = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY, response: token }) });
    if (!(await verify.json()).success) return NextResponse.json({ error: 'Falha na verificação anti-spam.' }, { status: 400 });
  }
  const db = getSupabase();
  const start = new Date(`${input.date}T${input.time}:00-03:00`); const end = new Date(start.getTime() + 60 * 60000);
  if (!Number.isFinite(start.getTime()) || start.getTime() <= Date.now()) return NextResponse.json({ error: 'Horário inválido ou passado.' }, { status: 400 });
  const { data: settings } = await db.from('mentor_settings').select('availability,availability_overrides,blocked_dates,session_buffer_minutes').limit(1).single();
  if (!settings || settings.blocked_dates?.includes(input.date) || !isAllowedSlot(input.date,input.time,settings.availability,settings.session_buffer_minutes,settings.availability_overrides||{})) return NextResponse.json({ error: 'Esse horário está fora da disponibilidade configurada.' }, { status: 409 });
  const calendar = await getCalendarClient();
  const { data: busy } = await calendar.freebusy.query({ requestBody: { timeMin: start.toISOString(), timeMax: end.toISOString(), timeZone: TZ, items: [{ id: process.env.GOOGLE_CALENDAR_ID || 'primary' }] } });
  if ((busy.calendars?.[process.env.GOOGLE_CALENDAR_ID || 'primary']?.busy || []).length) return NextResponse.json({ error: 'Este horário não está mais disponível.' }, { status: 409 });
  const { data: booking, error: insertError } = await db.from('bookings').insert({ start_at: start.toISOString(), end_at: end.toISOString(), full_name: input.fullName, startup_name: input.startup, email: input.email, whatsapp: input.whatsapp, format: input.format, priority_1: input.priority1, priority_2: input.priority2, challenge: input.challenge, consent_at: new Date().toISOString(), consent_version: '1.0', idempotency_key: input.idempotencyKey }).select('id').single();
  if (insertError || !booking) return NextResponse.json({ error: 'Este horário foi reservado por outra pessoa. Escolha outro.' }, { status: 409 });
  try {
    const axis1 = AXES.find(a => a.id === input.priority1)!.title; const axis2 = AXES.find(a => a.id === input.priority2)!.title;
    const event = await calendar.events.insert({ calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary', conferenceDataVersion: input.format === 'online' ? 1 : 0, requestBody: { summary: `Mentoria Metro — ${input.startup}`, description: [`Responsável: ${input.fullName}`, `Startup: ${input.startup}`, `E-mail: ${input.email}`, `WhatsApp: ${input.whatsapp}`, `Eixo de prioridade 1: ${axis1}`, `Eixo de prioridade 2: ${axis2}`, `Desafio: ${input.challenge || 'Não informado'}`, `Formato: ${input.format}`].join('\n'), start: { dateTime: start.toISOString(), timeZone: TZ }, end: { dateTime: end.toISOString(), timeZone: TZ }, attendees: [{ email: input.email }], ...(input.format === 'online' ? { conferenceData: { createRequest: { requestId: input.idempotencyKey } } } : {}) } });
    const { error: eventLinkError } = await db.from('bookings').update({ google_event_id: event.data.id, meet_url: event.data.hangoutLink || null }).eq('id', booking.id);
    if (eventLinkError) {
      if (event.data.id) await calendar.events.delete({ calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary', eventId: event.data.id });
      throw new Error('Could not link Calendar event to booking.');
    }
    const from = process.env.RESEND_FROM; const apiKey = process.env.RESEND_API_KEY;
    let emailSent = false;
    if (from && apiKey) {
      const mail = await new Resend(apiKey).emails.send({ from, to: [input.email,process.env.MENTOR_EMAIL].filter((value):value is string=>Boolean(value)), subject: 'Sua mentoria está confirmada', text: `Olá ${input.fullName}, sua mentoria com Humberto Mascarenhas está confirmada para ${start.toLocaleString('pt-BR',{timeZone:TZ})}.${event.data.hangoutLink ? ` Acessar Google Meet: ${event.data.hangoutLink}` : ''}` });
      emailSent = !mail.error;
    }
    return NextResponse.json({ id: booking.id, meetUrl: event.data.hangoutLink || null, emailSent }, { status: 201 });
  } catch (error) {
    await db.from('bookings').delete().eq('id', booking.id);
    console.error('Booking integration failed', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({ error: 'Não foi possível concluir agora. Tente outro horário.' }, { status: 502 });
  }
}
