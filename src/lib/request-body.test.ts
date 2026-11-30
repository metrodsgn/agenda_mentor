import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { readJsonBody } from './request-body';

describe('readJsonBody', () => {
  it('parses JSON within the configured limit', async () => {
    const request = new NextRequest('http://localhost/api', { method: 'POST', body: JSON.stringify({ ok: true }) });
    await expect(readJsonBody(request, 64)).resolves.toEqual({ ok: true, value: { ok: true } });
  });

  it('rejects a declared oversized body before parsing', async () => {
    const request = new NextRequest('http://localhost/api', { method: 'POST', headers: { 'content-length': '99' }, body: '{}' });
    await expect(readJsonBody(request, 10)).resolves.toEqual({ ok: false, reason: 'too-large' });
  });

  it('rejects an oversized streamed body and malformed JSON', async () => {
    const large = new NextRequest('http://localhost/api', { method: 'POST', body: JSON.stringify({ value: 'too long' }) });
    expect(await readJsonBody(large, 4)).toEqual({ ok: false, reason: 'too-large' });
    const malformed = new NextRequest('http://localhost/api', { method: 'POST', body: '{' });
    expect(await readJsonBody(malformed, 10)).toEqual({ ok: false, reason: 'invalid' });
  });
});
