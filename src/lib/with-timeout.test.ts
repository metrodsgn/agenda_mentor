import { describe, expect, it } from 'vitest';
import { withTimeout } from './with-timeout';

describe('withTimeout', () => {
  it('returns a result before the deadline', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 100, 'operation')).resolves.toBe('ok');
  });

  it('stops waiting when an external operation exceeds its deadline', async () => {
    await expect(withTimeout(new Promise<never>(() => {}), 1, 'Google request')).rejects.toThrow('Google request timed out.');
  });
});
