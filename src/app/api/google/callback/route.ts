import { NextRequest, NextResponse } from 'next/server';
import { getGoogleOAuth, getSupabase, encryptToken } from '@/lib/integrations';
import { hasAdminSession } from '@/lib/admin-auth';

export async function GET(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  if (!code || !state || state !== request.cookies.get('google_oauth_state')?.value) return NextResponse.json({ error: 'Invalid OAuth state.' }, { status: 400 });
  const oauth = getGoogleOAuth();
  const { tokens } = await oauth.getToken(code);
  if (!tokens.refresh_token) return NextResponse.json({ error: 'Google did not return a refresh token. Revoke the app grant and retry.' }, { status: 400 });
  oauth.setCredentials(tokens);
  const oauth2 = (await import('googleapis')).google.oauth2({ version: 'v2', auth: oauth });
  const { data: profile } = await oauth2.userinfo.get();
  const db = getSupabase();
  const { error } = await db.from('google_oauth_tokens').upsert({ id: 1, encrypted_refresh_token: encryptToken(tokens.refresh_token), scopes: (tokens.scope || '').split(' '), connected_email: profile.email, updated_at: new Date().toISOString() });
  if (error) return NextResponse.json({ error: 'Could not save Google connection.' }, { status: 500 });
  const response = NextResponse.redirect(new URL('/admin?connected=1', request.url));
  response.cookies.delete('google_oauth_state');
  return response;
}
