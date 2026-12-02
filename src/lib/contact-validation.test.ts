import { describe, expect, it } from 'vitest';
import { brazilianMobileSchema, caretPositionForDigitCount, emailSchema, formatBrazilianMobile, fullNameSchema, normalizeBrazilianMobile, startupNameSchema, suggestEmailCorrection } from './contact-validation';

describe('contact field validation and normalization', () => {
  it.each(['(85) 99999-9999', '85999999999', '+55 (85) 99999-9999', '5585999999999'])('normalizes Brazilian mobile %s to E.164', value => {
    expect(normalizeBrazilianMobile(value)).toBe('+5585999999999');
  });
  it.each(['123', '8599999999', '00999999999', '20999999999', '85888888888', '00999999999', 'abc85999999999'])('rejects incomplete or invalid WhatsApp %s', value => {
    expect(normalizeBrazilianMobile(value)).toBeNull();
  });
  it('maps the cursor by digit count after applying a mask', () => {
    expect(caretPositionForDigitCount('(85) 99999-9999', 3)).toBe(6);
  });
  it('formats while preserving a usable mobile display', () => {
    expect(formatBrazilianMobile('+55 (85) 99999-9999')).toBe('(85) 99999-9999');
    expect(formatBrazilianMobile('+55')).toBe('+55 ');
  });
  it('normalizes and validates participant names and startup names', () => {
    expect(fullNameSchema.safeParse('  Ana  Maria d’Ávila  ').success).toBe(true);
    expect(fullNameSchema.safeParse('Ana').success).toBe(false);
    expect(startupNameSchema.parse(' 3M  Saúde & Co. ')).toBe('3M Saúde & Co.');
    expect(fullNameSchema.parse(' Ana  Maria d’Ávila ')).toBe('Ana Maria d’Ávila');
  });
  it('trims and lowercases valid email, and only suggests known domain corrections', () => {
    expect(emailSchema.parse(' Founder@Example.com ')).toBe('founder@example.com');
    expect(suggestEmailCorrection('pessoa@gmai.com')).toBe('pessoa@gmail.com');
    expect(suggestEmailCorrection('pessoa@example.com')).toBeNull();
  });
  it('uses the same backend schema for canonical E.164 values', () => {
    expect(brazilianMobileSchema.parse('+55 (85) 99999-9999')).toBe('+5585999999999');
  });
});
