import { NextRequest, NextResponse } from 'next/server';
import { getGoogleOAuth, getSupabase, encryptToken, isGoogleCalendarConfigured, decryptToken } from '@/lib/integrations';
import { getPublicAppUrl, hasAdminSession } from '@/lib/admin-auth';

export async function GET(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  if (!code || !state || state !== request.cookies.get('google_oauth_state')?.value) return NextResponse.json({ error: 'Invalid OAuth state.' }, { status: 400 });
  const redirectUrl = getPublicAppUrl('/admin?connected=1');
  if (!redirectUrl) {
    const response = NextResponse.json({ error: 'APP_URL must be configured as the public application URL.' }, { status: 503 });
    response.cookies.delete('google_oauth_state');
    return response;
  }
  if (!isGoogleCalendarConfigured()) {
    const response = NextResponse.json({ error: 'A configuração necessária para salvar a conexão do Google está incompleta.' }, { status: 503 });
    response.cookies.delete('google_oauth_state');
    return response;
  }
  try {
    const oauth = getGoogleOAuth();
    const { tokens } = await oauth.getToken(code);
    if (!tokens.refresh_token) {
      const response = NextResponse.json({ error: 'Google did not return a refresh token. Revoke the app grant and retry.' }, { status: 400 });
      response.cookies.delete('google_oauth_state');
      return response;
    }
    oauth.setCredentials(tokens);
    const oauth2 = (await import('googleapis')).google.oauth2({ version: 'v2', auth: oauth });
    const { data: profile } = await oauth2.userinfo.get();
    if (!profile.email || profile.verified_email === false) throw new Error('Google account email is not verified.');
    const calendarApi = (await import('googleapis')).google.calendar({ version: 'v3', auth: oauth });
    await calendarApi.calendars.get({ calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary' }, { timeout: 15000, retry: false });
    const db = getSupabase();
    const { data: lock, error: lockError } = await db.rpc('begin_google_calendar_account_change', { p_new_email: profile.email });
    if (lockError || lock !== 'ok') {
      const target = getPublicAppUrl(`/admin?calendar=${lock === 'reservations' ? 'reservations' : 'error'}`)!;
      const response = NextResponse.redirect(target);
      response.cookies.delete('google_oauth_state');
      return response;
    }
    let previous: { encrypted_refresh_token: string; connected_email: string | null } | null = null;
    try {
      const { data, error: previousError } = await db.from('google_oauth_tokens').select('encrypted_refresh_token,connected_email').eq('id', 1).maybeSingle();
      if (previousError) throw new Error('Could not inspect previous Google connection.');
      previous = data;
      const { error } = await db.from('google_oauth_tokens').upsert({ id: 1, encrypted_refresh_token: encryptToken(tokens.refresh_token), scopes: (tokens.scope || '').split(' '), connected_email: profile.email, updated_at: new Date().toISOString() });
      if (error) throw new Error('Could not save Google connection.');
    } finally {
      try { await db.rpc('end_google_calendar_account_change'); } catch { /* The database lease expires automatically if release fails. */ }
    }
    if (previous?.encrypted_refresh_token && previous.connected_email?.toLowerCase() !== profile.email.toLowerCase()) {
      try { await oauth.revokeToken(decryptToken(previous.encrypted_refresh_token)); } catch { /* New connection is already active; old-grant cleanup is best effort. */ }
    }
    const response = NextResponse.redirect(redirectUrl);
    response.cookies.delete('google_oauth_state');
    return response;
  } catch {
    const response = NextResponse.json({ error: 'Não foi possível concluir a conexão com o Google. Confira a configuração e tente novamente.' }, { status: 502 });
    response.cookies.delete('google_oauth_state');
    return response;
  }
}
