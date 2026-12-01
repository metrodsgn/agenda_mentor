import { NextRequest, NextResponse } from 'next/server';
import { hasAdminSession } from '@/lib/admin-auth';
import { getCalendarClient, getSupabase, isGoogleCalendarConfigured } from '@/lib/integrations';

export async function GET(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const configured = isGoogleCalendarConfigured();
  if (!configured) return NextResponse.json({ configured: false, connected: false });
  try {
    const { data, error } = await getSupabase()
      .from('google_oauth_tokens')
      .select('connected_email')
      .eq('id', 1)
      .maybeSingle();
    if (error) return NextResponse.json({ configured: true, connected: false, error: 'Não foi possível verificar a conexão com o Google.' }, { status: 503 });
    if (!data) return NextResponse.json({ configured: true, connected: false, state: 'disconnected', email: null });
    try {
      const calendar = await getCalendarClient();
      await calendar.calendars.get({ calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary' }, { timeout: 10000, retry: false });
      return NextResponse.json({ configured: true, connected: true, state: 'connected', email: data.connected_email ?? null });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const expired = /invalid_grant|unauthorized|forbidden|invalid credentials/i.test(message);
      return NextResponse.json({ configured: true, connected: false, state: expired ? 'reauthorization_required' : 'verification_failed', email: data.connected_email ?? null, error: expired ? 'A autorização do Google expirou. Reconecte a conta.' : 'Não foi possível validar o acesso ao Google Calendar.' });
    }
  } catch {
    return NextResponse.json({ configured: true, connected: false, error: 'Não foi possível verificar a conexão com o Google.' }, { status: 503 });
  }
}
