import fs from 'node:fs';
import path from 'node:path';
import type {
  AuditLogEntry,
  BatchJob,
  CertificateMetadata,
  SignatureTemplate,
  UserAccount,
} from '../types/domain';
import { BUILTIN_TEMPLATES } from '../modules/signature_templates/defaultTemplates';
import type { EncryptedVaultBlob } from './cryptoVault';

export interface StoredUserRecord extends UserAccount {
  passwordHash: string;
}

export interface StoredCentralizedCertificate {
  metadata: CertificateMetadata;
  encryptedSecret: EncryptedVaultBlob;
}

export interface AppSettings {
  tempRetentionHours: number;
  maxBatchFiles: number;
  maxFileSizeMb: number;
  requireReauthForCentralizedSign: boolean;
}

export interface DatabaseState {
  users: StoredUserRecord[];
  certificates: StoredCentralizedCertificate[];
  templates: SignatureTemplate[];
  batches: BatchJob[];
  auditLogs: AuditLogEntry[];
  settings: AppSettings;
}

const DATA_ROOT = path.resolve(process.cwd(), 'server_data');
const DB_FILE = path.resolve(DATA_ROOT, 'certsign_db.json');
export const TEMP_SIGNED_DIR = path.resolve(DATA_ROOT, 'signed_temp');

function ensureDirectories(): void {
  if (!fs.existsSync(DATA_ROOT)) {
    fs.mkdirSync(DATA_ROOT, { recursive: true, mode: 0o700 });
  }
  if (!fs.existsSync(TEMP_SIGNED_DIR)) {
    fs.mkdirSync(TEMP_SIGNED_DIR, { recursive: true, mode: 0o700 });
  }
}

const DEFAULT_STATE: DatabaseState = {
  users: [],
  certificates: [],
  templates: BUILTIN_TEMPLATES,
  batches: [],
  auditLogs: [],
  settings: {
    tempRetentionHours: 24,
    maxBatchFiles: 50,
    maxFileSizeMb: 50,
    requireReauthForCentralizedSign: false,
  },
};

let cachedState: DatabaseState | null = null;

export function loadDb(): DatabaseState {
  ensureDirectories();
  if (cachedState) return cachedState;

  if (!fs.existsSync(DB_FILE)) {
    cachedState = structuredClone(DEFAULT_STATE);
    saveDb(cachedState);
    return cachedState;
  }

  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DatabaseState>;
    const migratedTemplates = (parsed.templates?.length ? parsed.templates : BUILTIN_TEMPLATES).map(
      (tpl) => {
        if (tpl.isDefault && tpl.placement?.style) {
          return {
            ...tpl,
            placement: {
              ...tpl.placement,
              style: {
                ...tpl.placement.style,
                borderColorHex:
                  tpl.placement.style.borderColorHex === '#1D4ED8'
                    ? '#686e78'
                    : tpl.placement.style.borderColorHex,
                accentColorHex:
                  tpl.placement.style.accentColorHex === '#1D4ED8'
                    ? '#686e78'
                    : tpl.placement.style.accentColorHex,
              },
            },
          };
        }
        return tpl;
      }
    );
    cachedState = {
      users: parsed.users ?? [],
      certificates: parsed.certificates ?? [],
      templates: migratedTemplates,
      batches: (parsed.batches ?? []).map((b) =>
        b.status === 'running' || b.status === 'queued'
          ? { ...b, status: 'interrupted' }
          : b
      ),
      auditLogs: parsed.auditLogs ?? [],
      settings: { ...DEFAULT_STATE.settings, ...(parsed.settings ?? {}) },
    };
    return cachedState;
  } catch {
    cachedState = structuredClone(DEFAULT_STATE);
    return cachedState;
  }
}

export function saveDb(state: DatabaseState): void {
  ensureDirectories();
  cachedState = state;
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, DB_FILE);
}

export function appendAuditLog(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
  const db = loadDb();
  const full: AuditLogEntry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    ...entry,
  };
  db.auditLogs.unshift(full);
  if (db.auditLogs.length > 2000) {
    db.auditLogs = db.auditLogs.slice(0, 2000);
  }
  saveDb(db);
  return full;
}

/**
 * Resolves a temporary signed PDF path strictly inside TEMP_SIGNED_DIR (prevents path traversal).
 */
export function resolveConfinedTempFile(batchId: string, docId: string): string {
  const safeBatch = batchId.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeDoc = docId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeBatch || !safeDoc) {
    throw new Error('Identificador de documento inválido.');
  }
  const target = path.resolve(TEMP_SIGNED_DIR, `${safeBatch}_${safeDoc}.pdf`);
  if (!target.startsWith(TEMP_SIGNED_DIR + path.sep)) {
    throw new Error('Caminho de arquivo fora do diretório confinado.');
  }
  return target;
}

export function cleanupExpiredTempFiles(maxAgeHours?: number): number {
  ensureDirectories();
  const db = loadDb();
  const hours = maxAgeHours ?? db.settings.tempRetentionHours;
  const cutoffMs = Date.now() - hours * 3600 * 1000;
  let removedCount = 0;

  for (const file of fs.readdirSync(TEMP_SIGNED_DIR)) {
    if (!file.endsWith('.pdf')) continue;
    const fullPath = path.resolve(TEMP_SIGNED_DIR, file);
    if (!fullPath.startsWith(TEMP_SIGNED_DIR + path.sep)) continue;
    const stat = fs.statSync(fullPath);
    if (stat.mtimeMs < cutoffMs) {
      fs.unlinkSync(fullPath);
      removedCount++;
    }
  }
  return removedCount;
}
