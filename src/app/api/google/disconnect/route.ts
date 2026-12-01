import { NextRequest, NextResponse } from 'next/server';
import { hasAdminSession, hasSameOrigin } from '@/lib/admin-auth';
import { decryptToken, getGoogleOAuth, getSupabase } from '@/lib/integrations';
import { withTimeout } from '@/lib/with-timeout';

export async function POST(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  if (!hasSameOrigin(request)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  const db = getSupabase();
  const { data: lock, error: lockError } = await withTimeout(db.rpc('begin_google_calendar_account_change_v2', { p_new_email: null }), 10_000, 'Google account lock');
  const operationToken = lock?.status === 'ok' && typeof lock.token === 'string' ? lock.token : null;
  if (lockError || !operationToken) return NextResponse.json({ error: lock?.status === 'reservations' ? 'Trate as reservas pendentes e futuras antes de desconectar a agenda.' : 'Não foi possível iniciar a desconexão com segurança.' }, { status: lock?.status === 'reservations' ? 409 : 503 });
  let refreshToken: string | null = null;
  let operationError = false;
  let revocationFailed = false;
  try {
    const { data: current, error: readError } = await withTimeout(db.from('google_oauth_tokens').select('encrypted_refresh_token').eq('id', 1).maybeSingle(), 10_000, 'Google token read');
    if (readError) return NextResponse.json({ error: 'Não foi possível verificar a conexão.' }, { status: 503 });
    if (!current) return NextResponse.json({ disconnected: true });
    refreshToken = decryptToken(current.encrypted_refresh_token);
    const { data: disconnected, error } = await withTimeout(db.rpc('disconnect_google_calendar_account', { p_operation_token: operationToken }), 10_000, 'Google token deletion');
    if (error || disconnected !== true) operationError = true;
    else {
      try { await withTimeout(getGoogleOAuth().revokeToken(refreshToken), 20_000, 'Google grant revocation'); }
      catch { revocationFailed = true; }
    }
  } finally {
    try { await withTimeout(db.rpc('end_google_calendar_account_change_v2', { p_operation_token: operationToken }), 10_000, 'Google account lock release'); } catch { /* Expired or superseded operations cannot release another owner's lock. */ }
  }
  if (operationError) return NextResponse.json({ error: 'A autorização expirou ou foi substituída. A conta não foi desconectada.' }, { status: 409 });
  if (!refreshToken) return NextResponse.json({ error: 'Não foi possível desconectar a conta.' }, { status: 503 });
  if (revocationFailed) return NextResponse.json({ disconnected: true, warning: 'Conta desconectada. A revogação no Google não foi confirmada.' });
  return NextResponse.json({ disconnected: true });
}
