import { NextResponse } from 'next/server';
import { getSupabase } from '@/lib/integrations';

export async function GET() {
  if (process.env.BOOKING_MODE !== 'production') {
    return NextResponse.json({ presencial_address: process.env.NEXT_PUBLIC_PRESENCIAL_ADDRESS || '' }, { headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    const { data, error } = await getSupabase().from('mentor_settings').select('presencial_address').limit(1).single();
    if (error) return NextResponse.json({ error: 'Booking information unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json({ presencial_address: data?.presencial_address || process.env.PRESENCIAL_ADDRESS || '' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Booking information unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
