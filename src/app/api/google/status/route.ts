import { NextRequest, NextResponse } from 'next/server';
import { hasAdminSession } from '@/lib/admin-auth';
import { getSupabase, isGoogleCalendarConfigured } from '@/lib/integrations';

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
    return NextResponse.json({ configured: true, connected: Boolean(data), email: data?.connected_email ?? null });
  } catch {
    return NextResponse.json({ configured: true, connected: false, error: 'Não foi possível verificar a conexão com o Google.' }, { status: 503 });
  }
}
