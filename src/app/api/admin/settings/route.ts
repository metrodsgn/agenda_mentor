import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { hasAdminSession, hasSameOrigin } from '@/lib/admin-auth';
import { getSupabase } from '@/lib/integrations';
import { readJsonBody } from '@/lib/request-body';
import { isValidIsoDate } from '@/lib/schedule';
import { invalidateMonthlyAvailabilityCache } from '@/lib/monthly-availability-cache';

const defaults = { timezone: 'America/Fortaleza', session_duration_minutes: 60, session_buffer_minutes: 30, availability: { '1': ['09:00-12:00','13:00-17:00'], '2': ['09:00-12:00','13:00-17:00'], '3': ['09:00-12:00','13:00-17:00'], '4': ['09:00-12:00','13:00-17:00'], '5': ['09:00-12:00','13:00-17:00'] }, availability_overrides: {} as Record<string,string[]>, blocked_dates: [] as string[], presencial_address: process.env.PRESENCIAL_ADDRESS || '' };
const windowsSchema = z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/)).max(4);
const schema = z.object({
  session_buffer_minutes: z.number().int().min(0).max(180).optional(),
  availability: z.record(z.string().regex(/^[0-6]$/), windowsSchema).optional(),
  availability_overrides: z.record(z.string().refine(isValidIsoDate), windowsSchema).optional(),
  blocked_dates: z.array(z.string().refine(isValidIsoDate)).max(180).optional(),
  presencial_address: z.string().trim().max(300).optional(),
}).superRefine(({ availability, availability_overrides }, context) => {
  for (const [day, windows] of [...Object.entries(availability ?? {}), ...Object.entries(availability_overrides ?? {})]) {
    const ranges = windows.map(window => {
      const [from, to] = window.split('-');
      const toMinutes = (value: string) => {
        const [hour, minute] = value.split(':').map(Number);
        return hour * 60 + minute;
      };
      return { start: toMinutes(from), end: toMinutes(to) };
    }).sort((a, b) => a.start - b.start);
    if (ranges.some(range => range.start >= range.end)) {
      context.addIssue({ code: 'custom', path: ['availability', day], message: 'Every availability interval must end after it starts.' });
    }
    if (ranges.some((range, index) => index > 0 && range.start < ranges[index - 1].end)) {
      context.addIssue({ code: 'custom', path: ['availability', day], message: 'Availability intervals on the same day cannot overlap.' });
    }
  }
}).refine(settings => Object.keys(settings).length > 0, { message: 'At least one setting must be provided.' });

export async function GET(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  if (process.env.BOOKING_MODE !== 'production') return NextResponse.json({ ...defaults, mode: 'demo' });
    const { data, error } = await getSupabase().from('mentor_settings').select('timezone,session_duration_minutes,session_buffer_minutes,availability,availability_overrides,blocked_dates,presencial_address').limit(1).single();
  if (error || !data) return NextResponse.json({ error: 'Settings unavailable.' }, { status: 500 });
  return NextResponse.json({ ...data, presencial_address: data.presencial_address || process.env.PRESENCIAL_ADDRESS || '', mode: 'production' });
}

export async function PATCH(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  if (!hasSameOrigin(request)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  const bodyResult = await readJsonBody(request, 16 * 1024);
  if (!bodyResult.ok) return NextResponse.json({ error: 'Invalid settings payload.' }, { status: bodyResult.reason === 'too-large' ? 413 : 400 });
  const parsed = schema.safeParse(bodyResult.value);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid availability settings.' }, { status: 400 });
  if (process.env.BOOKING_MODE !== 'production') return NextResponse.json({ ...defaults, ...parsed.data, mode: 'demo', saved: false });
  const { data: row } = await getSupabase().from('mentor_settings').select('id').limit(1).single();
  if (!row) return NextResponse.json({ error: 'Settings row is missing.' }, { status: 500 });
  const { error } = await getSupabase().from('mentor_settings').update(parsed.data).eq('id', row.id);
  if (error) return NextResponse.json({ error: 'Could not save settings.' }, { status: 500 });
  invalidateMonthlyAvailabilityCache();
  return NextResponse.json({ ...parsed.data, mode: 'production', saved: true });
}
