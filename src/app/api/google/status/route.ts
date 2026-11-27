import { NextRequest, NextResponse } from 'next/server';
import { hasAdminSession } from '@/lib/admin-auth';
import { getSupabase } from '@/lib/integrations';

export async function GET(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const configured = Boolean(
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.GOOGLE_REDIRECT_URI &&
    process.env.SUPABASE_URL &&
    process.env.SUPABASE_SERVICE_ROLE_KEY &&
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY
  );
  if (!configured || process.env.BOOKING_MODE !== 'production') {
    return NextResponse.json({ configured: configured && process.env.BOOKING_MODE === 'production', connected: false });
  }
  try {
    const { data, error } = await getSupabase()
      .from('google_oauth_tokens')
      .select('connected_email')
      .eq('id', 1)
      .maybeSingle();
    if (error) return NextResponse.json({ configured: true, connected: false, error: 'Não foi possível verificar a conexão com o Google.' }, { status: 503 });
    return NextResponse.json({ configured: true, connected: Boolean(data), email: data?.connected_email ?? null });
  } catch {
    return NextResponse.json({ configured: false, connected: false });
  }
}
