import { createHash } from 'node:crypto';
import { Resend } from 'resend';
import { MENTOR, TZ } from './constants';
import { getSupabase } from './integrations';

type BookingDetails = {
  bookingId: string;
  operationId: string;
  fullName: string;
  startup: string;
  email: string;
  whatsapp?: string;
  format: 'online' | 'presencial';
  startsAt: string;
  endsAt: string;
  meetUrl?: string | null;
  presencialAddress?: string | null;
  priority1?: string;
  priority2?: string;
  challenge?: string;
  decisionNote?: string | null;
};
export type BookingEmail = BookingDetails & (
  | { kind: 'confirmed' | 'cancelled' | 'requested' | 'approved' | 'expired' }
  | { kind: 'rejected'; decisionNote?: string | null }
  | { kind: 'rescheduled'; previousStartsAt: string; previousEndsAt: string }
);

export type EmailDelivery = { participant: boolean; mentor: boolean };

const htmlEntities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => htmlEntities[char]);

export function safeMeetUrl(value?: string | null) {
  try {
    const url = new URL(value || '');
    return url.protocol === 'https:' && url.hostname === 'meet.google.com' && !url.port && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function when(start: string, end: string) {
  const date = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  const time = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const from = new Date(start);
  const to = new Date(end);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime())) throw new Error('Invalid notification date.');
  return `${date.format(from)}, das ${time.format(from)} às ${time.format(to)}`;
}

export function buildBookingEmail(input: BookingEmail, recipientRole: 'participant' | 'mentor' = 'participant') {
  const titles: Record<BookingEmail['kind'], string> = {
    confirmed: 'Sua mentoria está confirmada', requested: recipientRole === 'mentor' ? `Nova solicitação de mentoria — ${input.startup}` : 'Recebemos sua solicitação de mentoria',
    approved: 'Sua mentoria foi aprovada', rejected: 'Sua solicitação de mentoria foi recusada', expired: 'Sua solicitação de mentoria expirou',
    rescheduled: 'Sua mentoria foi reagendada', cancelled: 'Sua mentoria foi cancelada',
  };
  const title = titles[input.kind];
  const current = when(input.startsAt, input.endsAt);
  const previous = input.kind === 'rescheduled' ? when(input.previousStartsAt, input.previousEndsAt) : null;
  const link = ['confirmed', 'approved', 'rescheduled'].includes(input.kind) && input.format === 'online' ? safeMeetUrl(input.meetUrl) : null;
  const description = input.kind === 'requested'
    ? recipientRole === 'mentor' ? 'Uma nova solicitação aguarda sua análise no painel administrativo.' : 'Sua solicitação foi encaminhada ao mentor e está aguardando aprovação. Quando houver uma decisão, uma notificação será solicitada por e-mail; a entrega depende do provedor e do endereço cadastrado.'
    : input.kind === 'rejected' ? 'O mentor não poderá realizar esta mentoria neste horário.'
      : input.kind === 'expired' ? 'O prazo para análise terminou e o horário foi liberado para novos pedidos.'
        : input.kind === 'cancelled' ? 'O encontro foi cancelado e o horário foi liberado na agenda.'
          : input.kind === 'rescheduled' ? 'Atualizamos a agenda. Confira abaixo o horário anterior e os novos detalhes do encontro.'
            : 'Sua mentoria foi aprovada. Confira os detalhes e prepare suas principais perguntas.';
  const label = input.kind === 'cancelled' ? 'Encontro cancelado' : input.kind === 'rescheduled' ? 'Novo horário' : 'Data e horário';
  const text = [
    title, `Olá, ${input.fullName}.`, description,
    `Startup: ${input.startup}`, `Mentor: ${MENTOR}`,
    ...(previous ? [`Horário anterior: ${previous}`] : []), `${label}: ${current}`,
    `Fuso horário: ${TZ} (UTC−03:00).`, `Formato: ${input.format === 'online' ? 'Online' : 'Presencial'}.`,
    ...(input.priority1 ? [`Eixo principal: ${input.priority1}`] : []), ...(input.priority2 ? [`Eixo complementar: ${input.priority2}`] : []),
    ...(input.format === 'presencial' ? [`Local: ${input.presencialAddress || 'A confirmar com o mentor'}`] : []),
    ...(recipientRole === 'mentor' && input.kind === 'requested' ? [`E-mail: ${input.email}`, ...(input.whatsapp ? [`WhatsApp: ${input.whatsapp}`] : []), 'Status: Aguardando aprovação.'] : []),
    ...(input.challenge ? [`Desafio: ${input.challenge}`] : []), ...(input.kind === 'rejected' && input.decisionNote ? [`Motivo informado pelo mentor: ${input.decisionNote}`] : []),
    ...(link ? [`Google Meet: ${link}`] : []),
    ...(['requested','rejected','expired'].includes(input.kind) ? [] : ['A atualização do Google Calendar pode chegar em uma mensagem separada.']), 'Metro Design · Mentoria',
  ].join('\n\n');
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>@media only screen and (max-width:600px){.email-content{padding:28px 20px!important}.email-title{font-size:28px!important}}</style></head>
<body style="margin:0;padding:0;background:#eeefec;color:#0a0a0a;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escapeHtml(title)} · ${escapeHtml(current)} · America/Fortaleza</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;background:#eeefec"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background:#ffffff;border-top:4px solid #ed2129">
<tr><td class="email-content" style="padding:40px 40px 24px"><p style="margin:0 0 32px;font-size:18px;font-weight:700;letter-spacing:2px">METRO <span style="font-weight:400;color:#626262">MENTORIA</span></p>
<h1 class="email-title" style="font-size:34px;line-height:1.15;letter-spacing:-1px;margin:0 0 24px">${escapeHtml(title)}.</h1>
<p style="font-size:16px;line-height:1.6">Olá, ${escapeHtml(input.fullName)}.</p><p style="font-size:16px;line-height:1.6;color:#626262">${escapeHtml(description)}</p>
<p style="font-size:15px;line-height:1.6"><strong>${escapeHtml(input.startup)}</strong><br>Mentoria com ${escapeHtml(MENTOR)}</p>
${input.priority1 || input.priority2 ? `<p style="font-size:14px;line-height:1.7;color:#626262">${input.priority1 ? `Eixo principal: ${escapeHtml(input.priority1)}<br>` : ''}${input.priority2 ? `Eixo complementar: ${escapeHtml(input.priority2)}` : ''}</p>` : ''}
${recipientRole === 'mentor' && input.kind === 'requested' ? `<p style="font-size:14px;line-height:1.6;color:#626262">E-mail: ${escapeHtml(input.email)}${input.whatsapp ? `<br>WhatsApp: ${escapeHtml(input.whatsapp)}` : ''}<br><strong>Status: Aguardando aprovação</strong></p>` : ''}
${input.challenge ? `<p style="font-size:14px;line-height:1.6;color:#626262">Desafio: ${escapeHtml(input.challenge)}</p>` : ''}
${input.kind === 'rejected' && input.decisionNote ? `<p style="font-size:14px;line-height:1.6;color:#626262">Motivo informado: ${escapeHtml(input.decisionNote)}</p>` : ''}
${input.kind === 'requested' && recipientRole === 'mentor' ? `<p style="margin:28px 0"><a href="${escapeHtml(process.env.APP_URL || '')}/admin" style="display:inline-block;padding:16px 24px;background:#0a0a0a;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700">Analisar solicitação</a></p>` : ''}
${previous ? `<div style="padding:16px 0;border-top:1px solid #d9dad6"><p style="margin:0 0 8px;font-size:12px;color:#626262;text-transform:uppercase;letter-spacing:1px">Horário anterior</p><p style="margin:0;line-height:1.6;font-size:16px">${escapeHtml(previous)}</p></div>` : ''}
<div style="padding:20px;background:#eeefec;border-left:3px solid #ed2129"><p style="margin:0 0 8px;font-size:12px;text-transform:uppercase;letter-spacing:1px">${label}</p><p style="margin:0;font-size:17px;font-weight:700;line-height:1.6">${escapeHtml(current)}</p><p style="margin:12px 0 0;color:#626262;font-size:13px">America/Fortaleza (UTC−03:00) · ${input.format === 'online' ? 'Online' : 'Presencial'}</p></div>
${input.format === 'presencial' ? `<p style="font-size:14px;line-height:1.6;color:#626262"><strong>Local:</strong> ${escapeHtml(input.presencialAddress || 'A confirmar com o mentor')}</p>` : ''}
${link ? `<p style="margin:28px 0"><a href="${escapeHtml(link)}" style="display:inline-block;padding:16px 24px;background:#0a0a0a;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700">Acessar Google Meet ↗</a></p><p style="font-size:12px;color:#626262;word-break:break-all">Ou copie o link: <a href="${escapeHtml(link)}" style="color:#0a0a0a">${escapeHtml(link)}</a></p>` : ''}
${['requested','rejected','expired'].includes(input.kind) ? '' : '<p style="margin:28px 0 0;font-size:13px;line-height:1.6;color:#626262">A atualização do Google Calendar pode chegar em uma mensagem separada.</p>'}</td></tr>
<tr><td style="padding:24px 40px;border-top:1px solid #d9dad6;color:#626262;font-size:12px;line-height:1.6">Metro Design · Mentoria<br>Mensagem sobre seu agendamento.</td></tr></table>
</td></tr></table></body></html>`;
  return { subject: `${title} · Metro Design`, html, text };
}

// Separate messages avoid exposing the participant's address to other recipients.
// Identical participant/mentor addresses share one delivery and one idempotency key.
export async function sendBookingEmail(input: BookingEmail): Promise<EmailDelivery> {
  const failed = { participant: false, mentor: false };
  if (process.env.BOOKING_MODE !== 'production') return failed;
  const from = process.env.RESEND_FROM;
  const apiKey = process.env.RESEND_API_KEY;
  if (!from || !apiKey) return failed;
  try {
    const participant = input.email.trim().toLowerCase();
    let configuredMentor = '';
    try {
      const { data } = await getSupabase().from('mentor_settings').select('notification_email').limit(1).single();
      configuredMentor = typeof data?.notification_email === 'string' ? data.notification_email : '';
    } catch { /* Keep the existing environment fallback if settings cannot be read. */ }
    const mentor = (configuredMentor || process.env.MENTOR_EMAIL || '').trim().toLowerCase();
    const resend = new Resend(apiKey);
    const delivered = new Map<string, boolean>();
    for (const recipient of new Set([participant, mentor].filter(Boolean))) {
      try {
        const recipientHash = createHash('sha256').update(recipient).digest('hex');
        const role = recipient === participant ? 'participant' : 'mentor';
        const template = buildBookingEmail(input, role);
        const result = await resend.emails.send({ from, to: [recipient], ...template }, {
          idempotencyKey: `mentoria/${input.kind}/${input.bookingId}/${input.operationId}/${recipientHash}`,
        });
        delivered.set(recipient, !result.error);
      } catch {
        delivered.set(recipient, false);
      }
    }
    return { participant: delivered.get(participant) === true, mentor: Boolean(mentor) && delivered.get(mentor) === true };
  } catch {
    // Never propagate provider errors into the already completed booking operation.
    return failed;
  }
}
