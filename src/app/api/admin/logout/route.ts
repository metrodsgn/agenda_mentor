import { NextRequest, NextResponse } from 'next/server';
import { COOKIE, hasSameOrigin } from '@/lib/admin-auth';
import { BOOKING_TEST_COOKIE } from '@/lib/booking-test';
export async function POST(request: NextRequest) { if (!hasSameOrigin(request)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 }); const response = NextResponse.json({ ok: true }); response.cookies.delete(COOKIE); response.cookies.delete(BOOKING_TEST_COOKIE); return response; }
