import type { CertificateMetadata } from '../../types/domain';
import { buildCertificateMetadata, parsePfxCertificate } from './icpBrasilParser';

const DB_NAME = 'CertSignLocalVaultDB';
const DB_VERSION = 1;
const STORE_NAME = 'local_certificates';

interface StoredLocalCertificateRecord {
  id: string;
  metadata: CertificateMetadata;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
}

export interface UnlockedLocalBundle {
  metadata: CertificateMetadata;
  privateKeyPem: string;
  certificatePem: string;
  chainPems: string[];
}

function bytesToB64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Falha ao abrir cofre local IndexedDB.'));
  });
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: 150000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function listLocalCertificates(): Promise<CertificateMetadata[]> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const records = (req.result as StoredLocalCertificateRecord[]) || [];
      resolve(records.map((r) => r.metadata));
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Parses and encrypts an A1 (.pfx/.p12) certificate locally inside the device using WebCrypto AES-GCM.
 * The private key never leaves the device.
 */
export async function saveLocalCertificate(options: {
  pfxBytes: Uint8Array;
  pfxPassword: string;
  devicePin: string;
  alias?: string;
  replaceId?: string;
}): Promise<CertificateMetadata> {
  const parsed = parsePfxCertificate(options.pfxBytes, options.pfxPassword);
  const metadata = buildCertificateMetadata(parsed, 'local', options.alias);
  if (options.replaceId) {
    metadata.id = options.replaceId;
  }

  const secretPayload = JSON.stringify({
    privateKeyPem: parsed.privateKeyPem,
    certificatePem: parsed.certificatePem,
    chainPems: parsed.chainPems,
  });

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await deriveAesKey(options.devicePin, salt);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    new TextEncoder().encode(secretPayload)
  );

  const record: StoredLocalCertificateRecord = {
    id: metadata.id,
    metadata,
    saltB64: bytesToB64(salt),
    ivB64: bytesToB64(iv),
    ciphertextB64: bytesToB64(new Uint8Array(encrypted)),
  };

  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return metadata;
}

export async function unlockLocalCertificate(
  certificateId: string,
  devicePin: string
): Promise<UnlockedLocalBundle> {
  const db = await openVaultDb();
  const record = await new Promise<StoredLocalCertificateRecord | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(certificateId);
    req.onsuccess = () => resolve(req.result as StoredLocalCertificateRecord | undefined);
    req.onerror = () => reject(req.error);
  });

  if (!record) {
    throw new Error('Certificado local não encontrado neste dispositivo.');
  }

  try {
    const salt = b64ToBytes(record.saltB64);
    const iv = b64ToBytes(record.ivB64);
    const ciphertext = b64ToBytes(record.ciphertextB64);
    const aesKey = await deriveAesKey(devicePin, salt);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      aesKey,
      ciphertext as unknown as BufferSource
    );
    const parsed = JSON.parse(new TextDecoder().decode(decrypted)) as {
      privateKeyPem: string;
      certificatePem: string;
      chainPems: string[];
    };
    return {
      metadata: record.metadata,
      ...parsed,
    };
  } catch {
    throw new Error('PIN do dispositivo incorreto ou cofre local corrompido.');
  }
}

export async function deleteLocalCertificate(certificateId: string): Promise<void> {
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(certificateId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
