import { google } from 'googleapis';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export function getSupabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase is not configured.');
  return createClient(url, key, { auth: { persistSession: false } });
}

export function getGoogleOAuth() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI } = process.env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI) throw new Error('Google OAuth is not configured.');
  return new google.auth.OAuth2({
    clientId: GOOGLE_CLIENT_ID,
    clientSecret: GOOGLE_CLIENT_SECRET,
    redirectUri: GOOGLE_REDIRECT_URI,
    transporterOptions: { timeout: 15_000, retryConfig: { retry: 0 } },
  });
}

export function isGoogleCalendarConfigured() {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.GOOGLE_REDIRECT_URI &&
    process.env.SUPABASE_URL &&
    process.env.SUPABASE_SERVICE_ROLE_KEY &&
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY &&
    /^[0-9a-f]{64}$/i.test(process.env.GOOGLE_TOKEN_ENCRYPTION_KEY)
  );
}

export function encryptToken(token: string) {
  const keyHex = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  if (!keyHex || !/^[0-9a-f]{64}$/i.test(keyHex)) throw new Error('GOOGLE_TOKEN_ENCRYPTION_KEY must be 32 bytes in hex.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv.toString('hex'), cipher.getAuthTag().toString('hex'), body.toString('hex')].join(':');
}

export function decryptToken(value: string) {
  const keyHex = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  if (!keyHex || !/^[0-9a-f]{64}$/i.test(keyHex)) throw new Error('Google token encryption key is missing.');
  const [ivHex, tagHex, bodyHex] = value.split(':');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(bodyHex, 'hex')), decipher.final()]).toString('utf8');
}

export async function getCalendarClient() {
  const db = getSupabase();
  const { data, error } = await db.from('google_oauth_tokens').select('encrypted_refresh_token').eq('id', 1).single();
  if (error || !data) throw new Error('Google Calendar has not been connected.');
  const auth = getGoogleOAuth();
  auth.setCredentials({ refresh_token: decryptToken(data.encrypted_refresh_token) });
  return google.calendar({ version: 'v3', auth });
}
