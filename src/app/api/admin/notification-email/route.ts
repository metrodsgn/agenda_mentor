import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { hasAdminSession, hasSameOrigin } from '@/lib/admin-auth';
import { getSupabase } from '@/lib/integrations';
import { readJsonBody } from '@/lib/request-body';

const schema = z.object({ email: z.union([z.string().trim().email().max(254), z.literal('')]) });

export async function GET(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const { data, error } = await getSupabase().from('mentor_settings').select('notification_email').eq('id', '11111111-1111-4111-8111-111111111111').single();
  if (error) return NextResponse.json({ error: 'Não foi possível carregar o e-mail de notificações.' }, { status: 503 });
  return NextResponse.json({ email: data.notification_email || process.env.MENTOR_EMAIL || '', saved: Boolean(data.notification_email) });
}

export async function PATCH(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  if (!hasSameOrigin(request)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  const body = await readJsonBody(request, 1024);
  if (!body.ok) return NextResponse.json({ error: 'Confira o e-mail informado.' }, { status: body.reason === 'too-large' ? 413 : 400 });
  const parsed = schema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ error: 'Informe um e-mail válido ou deixe o campo vazio.' }, { status: 400 });
  const { error } = await getSupabase().from('mentor_settings').update({ notification_email: parsed.data.email || null }).eq('id', '11111111-1111-4111-8111-111111111111');
  if (error) return NextResponse.json({ error: 'Não foi possível salvar o e-mail de notificações.' }, { status: 503 });
  return NextResponse.json({ email: parsed.data.email, saved: true, mode: process.env.BOOKING_MODE === 'production' ? 'production' : 'demo' });
}
