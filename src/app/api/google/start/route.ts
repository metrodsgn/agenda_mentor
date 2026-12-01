import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { getGoogleOAuth, isGoogleCalendarConfigured } from '@/lib/integrations';
import { hasAdminSession } from '@/lib/admin-auth';

export async function GET(request: import('next/server').NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  if (!isGoogleCalendarConfigured()) return NextResponse.json({ error: 'Configure as credenciais OAuth, Supabase e a chave de criptografia do Google Calendar.' }, { status: 503 });
  const oauth = getGoogleOAuth();
  const state = randomBytes(32).toString('hex');
  const response = NextResponse.redirect(oauth.generateAuthUrl({ access_type: 'offline', prompt: 'select_account consent', scope: ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.readonly', 'openid', 'email'], state }));
  response.cookies.set('google_oauth_state', state, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 600, path: '/' });
  return response;
}
