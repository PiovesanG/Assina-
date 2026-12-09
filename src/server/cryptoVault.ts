import crypto from 'node:crypto';

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_VAULT_SECRET = crypto.randomBytes(32).toString('hex');

export function isVaultMasterKeyConfigured(): boolean {
  return Boolean(process.env.VAULT_MASTER_KEY && process.env.VAULT_MASTER_KEY.trim().length >= 16);
}

function getSessionSecret(): Buffer {
  const envSecret = process.env.SESSION_SECRET?.trim();
  const raw = envSecret && envSecret.length >= 16 ? envSecret : EPHEMERAL_SESSION_SECRET;
  return crypto.createHash('sha256').update(raw).digest();
}

function getVaultMasterKey(): Buffer {
  const envKey = process.env.VAULT_MASTER_KEY?.trim();
  const raw = envKey && envKey.length >= 16 ? envKey : EPHEMERAL_VAULT_SECRET;
  return crypto.scryptSync(raw, 'certsign-a1-vault-domain-v1', 32);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export interface SessionPayload {
  userId: string;
  email: string;
  role: 'admin' | 'operator' | 'auditor';
  exp: number;
  jti: string;
}

export function createSessionToken(
  user: { id: string; email: string; role: 'admin' | 'operator' | 'auditor' },
  ttlMs = 8 * 60 * 60 * 1000
): string {
  const payload: SessionPayload = {
    userId: user.id,
    email: user.email,
    role: user.role,
    exp: Date.now() + ttlMs,
    jti: crypto.randomUUID(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string,
  revokedJtis: Set<string>
): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload.userId || !payload.exp || Date.now() > payload.exp) {
      return null;
    }
    if (revokedJtis.has(payload.jti)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export interface EncryptedVaultBlob {
  ivHex: string;
  tagHex: string;
  ciphertextHex: string;
  keyFingerprint: string;
}

export function encryptVaultSecret(plaintextJson: string): EncryptedVaultBlob {
  const key = getVaultMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintextJson, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const keyFingerprint = crypto.createHash('sha256').update(key).digest('hex').slice(0, 12);

  return {
    ivHex: iv.toString('hex'),
    tagHex: tag.toString('hex'),
    ciphertextHex: encrypted.toString('hex'),
    keyFingerprint,
  };
}

export function decryptVaultSecret(blob: EncryptedVaultBlob): string {
  const key = getVaultMasterKey();
  const iv = Buffer.from(blob.ivHex, 'hex');
  const tag = Buffer.from(blob.tagHex, 'hex');
  const ciphertext = Buffer.from(blob.ciphertextHex, 'hex');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}
