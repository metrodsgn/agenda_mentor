import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  hasAdminSession: vi.fn((request: NextRequest) => request.cookies.get('mentoria_admin')?.value === 'valid'),
  hasSameOrigin: vi.fn((request: NextRequest) => request.headers.get('origin') === 'https://agenda.metrodesign.com.br'),
  update: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
  single: vi.fn(async () => ({ data: { notification_email: 'mentor@example.com' }, error: null })),
}));

vi.mock('@/lib/admin-auth', () => ({ hasAdminSession: mocks.hasAdminSession, hasSameOrigin: mocks.hasSameOrigin }));
vi.mock('@/lib/integrations', () => ({ getSupabase: () => ({ from: () => ({ select: () => ({ eq: () => ({ single: mocks.single }) }), update: mocks.update }) }) }));

import { GET, PATCH } from './notification-email/route';

describe('admin mentor notification email', () => {
  beforeEach(() => { vi.clearAllMocks(); process.env.BOOKING_MODE = 'production'; });

  it('requires an admin session to read the configured address', async () => {
    const response = await GET(new NextRequest('https://agenda.test/api/admin/notification-email'));
    expect(response.status).toBe(401);
  });

  it('requires same origin and a valid address to update settings', async () => {
    const forbidden = await PATCH(new NextRequest('https://agenda.test/api/admin/notification-email', { method: 'PATCH', headers: { cookie: 'mentoria_admin=valid', origin: 'https://evil.test', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'mentor@example.com' }) }));
    expect(forbidden.status).toBe(403);
    const invalid = await PATCH(new NextRequest('https://agenda.test/api/admin/notification-email', { method: 'PATCH', headers: { cookie: 'mentoria_admin=valid', origin: 'https://agenda.metrodesign.com.br', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'bad-address' }) }));
    expect(invalid.status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('loads and persists the mentor address separately from availability', async () => {
    const read = await GET(new NextRequest('https://agenda.test/api/admin/notification-email', { headers: { cookie: 'mentoria_admin=valid' } }));
    expect(await read.json()).toMatchObject({ email: 'mentor@example.com', saved: true });
    const saved = await PATCH(new NextRequest('https://agenda.test/api/admin/notification-email', { method: 'PATCH', headers: { cookie: 'mentoria_admin=valid', origin: 'https://agenda.metrodesign.com.br', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'new@example.com' }) }));
    expect(saved.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ notification_email: 'new@example.com' });
  });
});
