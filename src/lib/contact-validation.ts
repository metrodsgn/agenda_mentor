import { z } from 'zod';

const VALID_DDDS = new Set([
  '11','12','13','14','15','16','17','18','19','21','22','24','27','28',
  '31','32','33','34','35','37','38','41','42','43','44','45','46','47','48','49',
  '51','53','54','55','61','62','63','64','65','66','67','68','69','71','73','74','75','77','79',
  '81','82','83','84','85','86','87','88','89','91','92','93','94','95','96','97','98','99',
]);

export function normalizeBrazilianMobile(value: string): string | null {
  if (/[\p{L}]/u.test(value)) return null;
  let digits = value.replace(/\D/g, '');
  if (digits.startsWith('0055')) digits = digits.slice(4);
  else if (digits.startsWith('55') && digits.length >= 12) digits = digits.slice(2);
  if (digits.length !== 11) return null;
  const ddd = digits.slice(0, 2);
  const subscriber = digits.slice(2);
  if (!VALID_DDDS.has(ddd) || subscriber[0] !== '9' || /^([0-9])\1+$/.test(digits)) return null;
  return `+55${digits}`;
}

export function formatBrazilianMobile(value: string): string {
  let digits = value.replace(/\D/g, '');
  const hasExplicitPrefix = /^\s*(?:\+55|0055)/.test(value);
  if (hasExplicitPrefix && digits.startsWith('0055')) {
    if (digits.length <= 4) return '+55 ';
    digits = digits.slice(4);
  } else if (hasExplicitPrefix && digits.startsWith('55')) {
    if (digits.length <= 2) return '+55 ';
    digits = digits.slice(2);
  } else if (digits.length > 11 && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  digits = digits.slice(0, 11);
  if (!digits) return '';
  const ddd = digits.slice(0, 2);
  const number = digits.slice(2);
  if (digits.length <= 2) return `(${digits}`;
  if (number.length <= 4) return `(${ddd}) ${number}`;
  if (number.length <= 8) return `(${ddd}) ${number.slice(0, 4)}-${number.slice(4)}`;
  return `(${ddd}) ${number.slice(0, 5)}-${number.slice(5, 9)}`;
}


export const fullNameSchema = z.string().trim().transform(value => value.replace(/\s+/g, ' ')).pipe(z.string().min(2, 'Informe seu nome completo.').max(120, 'Use até 120 caracteres no nome.').refine(value => {
  return /\p{L}/u.test(value) && !/[\p{C}\p{S}]/u.test(value) && value.split(' ').length >= 2;
}, 'Informe seu nome completo.'));

export const startupNameSchema = z.string().trim().transform(value => value.replace(/\s+/g, ' ')).pipe(z.string().min(2, 'Informe o nome da sua startup.').max(120, 'Use até 120 caracteres na startup.').refine(value => /[\p{L}\p{N}]/u.test(value) && !/[\p{C}]/u.test(value), 'Informe o nome da sua startup.'));
export const emailSchema = z.string().trim().max(254).email('Digite um endereço de e-mail válido.').transform(value => value.toLowerCase());
export const brazilianMobileSchema = z.string().transform(normalizeBrazilianMobile).refine((value): value is string => value !== null, 'Informe um WhatsApp válido com DDD.');

const DOMAIN_TYPOS: Record<string, string> = { 'gmai.com':'gmail.com', 'gmil.com':'gmail.com', 'hotmai.com':'hotmail.com', 'outlok.com':'outlook.com', 'yaho.com':'yahoo.com' };
export function suggestEmailCorrection(value: string) {
  const domain = value.trim().toLowerCase().split('@')[1];
  return domain && DOMAIN_TYPOS[domain] ? `${value.trim().split('@')[0]}@${DOMAIN_TYPOS[domain]}` : null;
}

export function caretPositionForDigitCount(formattedValue: string, digitCount: number) {
  if (digitCount <= 0) return 0;
  let seen = 0;
  for (let index = 0; index < formattedValue.length; index += 1) {
    if (/\d/.test(formattedValue[index])) seen += 1;
    if (seen >= digitCount) return index + 1;
  }
  return formattedValue.length;
}
