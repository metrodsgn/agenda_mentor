import { NextRequest, NextResponse } from 'next/server';
import { COOKIE, hasSameOrigin } from '@/lib/admin-auth';
export async function POST(request: NextRequest) { if (!hasSameOrigin(request)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 }); const response = NextResponse.json({ ok: true }); response.cookies.delete(COOKIE); return response; }
