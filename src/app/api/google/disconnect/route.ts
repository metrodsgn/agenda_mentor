import { NextRequest, NextResponse } from 'next/server';
import { hasAdminSession, hasSameOrigin } from '@/lib/admin-auth';
import { decryptToken, getGoogleOAuth, getSupabase } from '@/lib/integrations';

export async function POST(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  if (!hasSameOrigin(request)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  const db = getSupabase();
  const { data: lock, error: lockError } = await db.rpc('begin_google_calendar_account_change', { p_new_email: null });
  if (lockError || lock !== 'ok') return NextResponse.json({ error: lock === 'reservations' ? 'Trate as reservas pendentes e futuras antes de desconectar a agenda.' : 'Não foi possível iniciar a desconexão com segurança.' }, { status: lock === 'reservations' ? 409 : 503 });
  let refreshToken: string | null = null;
  let deleteError = false;
  try {
    const { data: current, error: readError } = await db.from('google_oauth_tokens').select('encrypted_refresh_token').eq('id', 1).maybeSingle();
    if (readError) return NextResponse.json({ error: 'Não foi possível verificar a conexão.' }, { status: 503 });
    if (!current) return NextResponse.json({ disconnected: true });
    refreshToken = decryptToken(current.encrypted_refresh_token);
    const { error } = await db.from('google_oauth_tokens').delete().eq('id', 1);
    if (error) deleteError = true;
  } finally {
    try { await db.rpc('end_google_calendar_account_change'); } catch { /* The database lease expires automatically if release fails. */ }
  }
  if (deleteError || !refreshToken) return NextResponse.json({ error: 'Não foi possível desconectar a conta.' }, { status: 503 });
  try {
    const oauth = getGoogleOAuth();
    await oauth.revokeToken(refreshToken);
  } catch { return NextResponse.json({ disconnected: true, warning: 'Conta desconectada. A revogação no Google não foi confirmada.' }); }
  return NextResponse.json({ disconnected: true });
}
