/**
 * SECRET MANAGEMENT & REDACTION HELPERS
 * =====================================
 * - Prefers environment variables (e.g., WA_API_TOKEN) for runtime secrets.
 * - Encrypts UI-configured secrets at rest using AES-256-GCM before storing in SQLite.
 * - Redacts secret values from error messages, gateway responses, and audit logs.
 */

import crypto from 'crypto';
import { getJwtSecret } from './auth.js';

const ENC_PREFIX = 'enc:v1:';

function getEncryptionKey() {
  const material = process.env.WA_SECRET_KEY || getJwtSecret();
  return crypto.createHash('sha256').update(`pinjaman-secret-store:${material}`).digest();
}

export function isEncryptedSecret(value) {
  return typeof value === 'string' && value.startsWith(ENC_PREFIX);
}

export function encryptSecret(plaintext) {
  if (!plaintext || typeof plaintext !== 'string' || !plaintext.trim()) {
    return '';
  }
  const trimmed = plaintext.trim();
  if (isEncryptedSecret(trimmed)) {
    return trimmed;
  }

  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${ENC_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(stored) {
  if (!stored || typeof stored !== 'string') {
    return '';
  }
  if (!isEncryptedSecret(stored)) {
    // Legacy plaintext fallback for backwards compatibility with pre-hardening DB rows
    return stored;
  }

  const payload = stored.slice(ENC_PREFIX.length);
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Format secret terenkripsi tidak valid.');
  }

  const [ivHex, tagHex, cipherHex] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));

  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(cipherHex, 'hex')),
    decipher.final()
  ]);
  return decrypted.toString('utf8');
}

export function redactSecret(text, secret) {
  if (text === null || text === undefined) return text;
  const str = String(text);
  if (!secret || typeof secret !== 'string' || secret.length < 4) {
    return str;
  }
  return str.split(secret).join('[REDACTED]');
}

export function resolveWhatsAppConfig(settings = {}) {
  const provider = (process.env.WA_API_PROVIDER || settings?.wa_api_provider || 'direct').toLowerCase();
  const endpoint = process.env.WA_API_ENDPOINT || settings?.wa_api_endpoint || '';
  const envToken = process.env.WA_API_TOKEN || '';
  let dbToken = '';
  let tokenSource = 'NONE';

  if (envToken) {
    tokenSource = 'ENV';
  } else if (settings?.wa_api_token) {
    dbToken = decryptSecret(settings.wa_api_token);
    if (dbToken) {
      tokenSource = isEncryptedSecret(settings.wa_api_token) ? 'ENCRYPTED_STORE' : 'DB_LEGACY';
    }
  }

  return {
    provider,
    endpoint,
    token: envToken || dbToken,
    tokenSource
  };
}
