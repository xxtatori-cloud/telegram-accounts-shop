import crypto from 'node:crypto';

/**
 * Шифрование секретов (сессии Telethon, коды входа, пароли) ключом SESSION_KEY.
 * Формат совместим с Python-программой доступа: base64(nonce[12] || ciphertext || tag[16]), AES-256-GCM.
 * Ключ = SHA-256(SESSION_KEY).
 */
export function deriveSessionKey(sessionKey: string): Buffer {
  return crypto.createHash('sha256').update(sessionKey, 'utf8').digest();
}

export function encryptSecret(plain: string, sessionKey: string): string {
  if (!sessionKey) throw new Error('SESSION_KEY не задан.');
  const key = deriveSessionKey(sessionKey);
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([nonce, ciphertext, tag]).toString('base64');
}

export function decryptSecret(encoded: string, sessionKey: string): string {
  if (!sessionKey) throw new Error('SESSION_KEY не задан.');
  const key = deriveSessionKey(sessionKey);
  const buf = Buffer.from(encoded, 'base64');
  if (buf.length < 12 + 16) throw new Error('Повреждённые зашифрованные данные.');
  const nonce = buf.subarray(0, 12);
  const tag = buf.subarray(buf.length - 16);
  const ciphertext = buf.subarray(12, buf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}
