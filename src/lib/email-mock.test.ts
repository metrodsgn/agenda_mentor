import { describe, expect, it } from 'vitest';
import { MockResend } from './email-mock';

describe('Resend adapter mock', () => {
  it('records a confirmation for the participant and mentor without contacting Resend', async () => {
    const mailer = new MockResend();
    const result = await mailer.send({ to: ['founder@example.test','mentor@example.test'], subject: 'Mentoria confirmada', text: 'Exemplo de confirmação.' });
    expect(result.id).toBe('mock-email-1');
    expect(mailer.sent[0].to).toEqual(['founder@example.test','mentor@example.test']);
  });
});
