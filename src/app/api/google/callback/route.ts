import { NextRequest, NextResponse } from 'next/server';
import { getGoogleOAuth, getSupabase, encryptToken, isGoogleCalendarConfigured, decryptToken } from '@/lib/integrations';
import { getPublicAppUrl, hasAdminSession } from '@/lib/admin-auth';
import { withTimeout } from '@/lib/with-timeout';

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
    const { data: profile } = await oauth2.userinfo.get({}, { timeout: 15_000, retry: false });
    if (!profile.email || profile.verified_email === false) throw new Error('Google account email is not verified.');
    const calendarApi = (await import('googleapis')).google.calendar({ version: 'v3', auth: oauth });
    await calendarApi.calendars.get({ calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary' }, { timeout: 15000, retry: false });
    const db = getSupabase();
    const { data: lock, error: lockError } = await withTimeout(db.rpc('begin_google_calendar_account_change_v2', { p_new_email: profile.email }), 10_000, 'Google account lock');
    const operationToken = lock?.status === 'ok' && typeof lock.token === 'string' ? lock.token : null;
    if (lockError || !operationToken) {
      const target = getPublicAppUrl(`/admin?calendar=${lock?.status === 'reservations' ? 'reservations' : 'error'}`)!;
      const response = NextResponse.redirect(target);
      response.cookies.delete('google_oauth_state');
      return response;
    }
    let previous: { encrypted_refresh_token: string; connected_email: string | null } | null = null;
    let previousGrantRevocationFailed = false;
    try {
      const { data, error: previousError } = await withTimeout(db.from('google_oauth_tokens').select('encrypted_refresh_token,connected_email').eq('id', 1).maybeSingle(), 10_000, 'Google token read');
      if (previousError) throw new Error('Could not inspect previous Google connection.');
      previous = data;
      const { data: completed, error } = await withTimeout(db.rpc('complete_google_calendar_account_change', {
        p_operation_token: operationToken,
        p_encrypted_refresh_token: encryptToken(tokens.refresh_token),
        p_scopes: (tokens.scope || '').split(' ').filter(Boolean),
        p_email: profile.email,
      }), 10_000, 'Google token update');
      if (error || completed !== true) throw new Error('Google account change operation expired or lost ownership.');
      if (previous?.encrypted_refresh_token && previous.connected_email?.toLowerCase() !== profile.email.toLowerCase()) {
        try { await withTimeout(oauth.revokeToken(decryptToken(previous.encrypted_refresh_token)), 20_000, 'Previous Google grant revocation'); }
        catch { previousGrantRevocationFailed = true; }
      }
    } finally {
      try { await withTimeout(db.rpc('end_google_calendar_account_change_v2', { p_operation_token: operationToken }), 10_000, 'Google account lock release'); } catch { /* Expired or superseded operations cannot release another owner's lock. */ }
    }
    const response = NextResponse.redirect(redirectUrl);
    if (previousGrantRevocationFailed) response.headers.set('x-google-old-grant-revocation', 'failed');
    response.cookies.delete('google_oauth_state');
    return response;
  } catch {
    const response = NextResponse.json({ error: 'Não foi possível concluir a conexão com o Google. Confira a configuração e tente novamente.' }, { status: 502 });
    response.cookies.delete('google_oauth_state');
    return response;
  }
}
