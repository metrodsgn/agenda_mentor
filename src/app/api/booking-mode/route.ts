import { connection, NextResponse } from 'next/server';
import { getBookingTestConfig } from '@/lib/booking-test';

export async function GET() {
  await connection();
  return NextResponse.json({ testMode: getBookingTestConfig().enabled }, { headers: { 'Cache-Control': 'no-store' } });
}
