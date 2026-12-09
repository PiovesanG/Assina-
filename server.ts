import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import JSZip from 'jszip';
import { z } from 'zod';
import {
  buildCertificateMetadata,
  computeCertificateStatus,
  parsePfxCertificate,
} from './src/modules/certificates/icpBrasilParser';
import { computeSha256HexSync, signPdfWithA1 } from './src/modules/signature_engine/padesSigner';
import type { BatchDocumentResult, BatchJob, SignaturePlacement, SignatureTemplate, UserAccount } from './src/types/domain';
import {
  createSessionToken,
  decryptVaultSecret,
  encryptVaultSecret,
  hashPassword,
  isVaultMasterKeyConfigured,
  verifyPassword,
  verifySessionToken,
  type SessionPayload,
} from './src/server/cryptoVault';
import {
  appendAuditLog,
  cleanupExpiredTempFiles,
  loadDb,
  resolveConfinedTempFile,
  saveDb,
  TEMP_SIGNED_DIR,
} from './src/server/storage';

const PORT = 3000;
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '120mb' }));

const revokedTokens = new Set<string>();
const loginAttemptTracker = new Map<string, { count: number; lockedUntil: number }>();

interface AuthenticatedRequest extends Request {
  auth?: SessionPayload;
  currentUser?: UserAccount;
}

function getAttemptKey(req: Request, email: string): string {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  return `${ip}::${email.toLowerCase().trim()}`;
}

function checkRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const rec = loginAttemptTracker.get(key);
  if (!rec) return { allowed: true, retryAfterSec: 0 };
  if (rec.lockedUntil > Date.now()) {
    return { allowed: false, retryAfterSec: Math.ceil((rec.lockedUntil - Date.now()) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordFailedAttempt(key: string): void {
  const existing = loginAttemptTracker.get(key);
  const nextCount = (existing?.count ?? 0) + 1;
  if (nextCount >= 5) {
    loginAttemptTracker.set(key, { count: nextCount, lockedUntil: Date.now() + 15 * 60 * 1000 });
  } else {
    loginAttemptTracker.set(key, { count: nextCount, lockedUntil: 0 });
  }
}

function clearAttempts(key: string): void {
  loginAttemptTracker.delete(key);
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sessão não autenticada.' });
    return;
  }
  const token = header.slice(7).trim();
  const payload = verifySessionToken(token, revokedTokens);
  if (!payload) {
    res.status(401).json({ error: 'Sessão expirada ou inválida. Faça login novamente.' });
    return;
  }
  const db = loadDb();
  const user = db.users.find((u) => u.id === payload.userId && u.active);
  if (!user) {
    res.status(401).json({ error: 'Usuário desativado ou inexistente.' });
    return;
  }
  req.auth = payload;
  req.currentUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
    createdAt: user.createdAt,
  };
  next();
}

function requireRole(roles: Array<'admin' | 'operator' | 'auditor'>) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.currentUser || !roles.includes(req.currentUser.role)) {
      res.status(403).json({ error: 'Permissão insuficiente para esta operação.' });
      return;
    }
    next();
  };
}

// ---------------- AUTHENTICATION ROUTES ----------------

app.get('/api/auth/bootstrap-status', (_req: Request, res: Response) => {
  const db = loadDb();
  const envAdminPass = process.env.ADMIN_BOOTSTRAP_PASSWORD?.trim();
  res.json({
    needsAdminClaim: db.users.length === 0 && !envAdminPass,
    envBootstrapConfigured: Boolean(envAdminPass),
    vaultMasterKeyConfigured: isVaultMasterKeyConfigured(),
  });
});

app.post('/api/auth/auto-session', (_req: Request, res: Response) => {
  const db = loadDb();
  let activeUser =
    db.users.find((u) => u.active && u.role === 'admin') ??
    db.users.find((u) => u.active);

  if (!activeUser) {
    activeUser = {
      id: crypto.randomUUID(),
      name: 'Operador Principal',
      email: 'operador@assinae.local',
      role: 'admin',
      active: true,
      createdAt: new Date().toISOString(),
      passwordHash: '',
    };
    db.users.push(activeUser);
    saveDb(db);
  }

  // Ensure passwordless direct-access sessions aren't blocked on Modalidade B by a legacy account password
  if (db.settings.requireReauthForCentralizedSign) {
    db.settings.requireReauthForCentralizedSign = false;
    saveDb(db);
  }

  appendAuditLog({
    action: 'login',
    operatorId: activeUser.id,
    operatorName: activeUser.name,
    operatorEmail: activeUser.email,
    details: 'Sessão direta iniciada sem exigência de senha.',
    status: 'success',
  });

  const token = createSessionToken(activeUser);
  res.json({
    token,
    user: {
      id: activeUser.id,
      name: activeUser.name,
      email: activeUser.email,
      role: activeUser.role,
      active: activeUser.active,
      createdAt: activeUser.createdAt,
    },
  });
});

const claimAdminSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email().max(160),
  password: z.string().min(8).max(128),
});

app.post('/api/auth/claim-admin', (req: Request, res: Response) => {
  const db = loadDb();
  if (db.users.length > 0 || process.env.ADMIN_BOOTSTRAP_PASSWORD?.trim()) {
    res.status(409).json({ error: 'O administrador inicial já foi configurado.' });
    return;
  }
  const parsed = claimAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Informe nome, e-mail válido e senha com no mínimo 8 caracteres.' });
    return;
  }

  const newUser = {
    id: crypto.randomUUID(),
    name: parsed.data.name.trim(),
    email: parsed.data.email.trim().toLowerCase(),
    role: 'admin' as const,
    active: true,
    createdAt: new Date().toISOString(),
    passwordHash: hashPassword(parsed.data.password),
  };

  db.users.push(newUser);
  saveDb(db);

  appendAuditLog({
    action: 'login',
    operatorId: newUser.id,
    operatorName: newUser.name,
    operatorEmail: newUser.email,
    details: 'Configuração inicial do administrador e autenticação realizada.',
    status: 'success',
  });

  const token = createSessionToken(newUser);
  res.json({
    token,
    user: {
      id: newUser.id,
      name: newUser.name,
      email: newUser.email,
      role: newUser.role,
      active: newUser.active,
      createdAt: newUser.createdAt,
    },
  });
});

const loginSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(1).max(128),
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Credenciais em formato inválido.' });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const attemptKey = getAttemptKey(req, email);
  const limit = checkRateLimit(attemptKey);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Muitas tentativas de acesso. Aguarde ${limit.retryAfterSec} segundos.`,
    });
    return;
  }

  const db = loadDb();
  const envAdminPass = process.env.ADMIN_BOOTSTRAP_PASSWORD?.trim();

  // If ADMIN_BOOTSTRAP_PASSWORD is configured and matches for first/admin sign-in
  if (db.users.length === 0 && envAdminPass && parsed.data.password === envAdminPass) {
    const adminUser = {
      id: crypto.randomUUID(),
      name: 'Administrador Principal',
      email,
      role: 'admin' as const,
      active: true,
      createdAt: new Date().toISOString(),
      passwordHash: hashPassword(envAdminPass),
    };
    db.users.push(adminUser);
    saveDb(db);
    clearAttempts(attemptKey);
    const token = createSessionToken(adminUser);
    res.json({
      token,
      user: {
        id: adminUser.id,
        name: adminUser.name,
        email: adminUser.email,
        role: adminUser.role,
        active: adminUser.active,
        createdAt: adminUser.createdAt,
      },
    });
    return;
  }

  const user = db.users.find((u) => u.email === email && u.active);
  const validEnvOverride = Boolean(
    user && user.role === 'admin' && envAdminPass && parsed.data.password === envAdminPass
  );

  if (!user || (!validEnvOverride && !verifyPassword(parsed.data.password, user.passwordHash))) {
    recordFailedAttempt(attemptKey);
    appendAuditLog({
      action: 'login_failed',
      operatorId: user?.id ?? 'anonymous',
      operatorName: user?.name ?? 'Desconhecido',
      operatorEmail: email,
      details: 'Tentativa de login com credenciais inválidas.',
      status: 'warning',
    });
    res.status(401).json({ error: 'E-mail ou senha inválidos.' });
    return;
  }

  clearAttempts(attemptKey);
  appendAuditLog({
    action: 'login',
    operatorId: user.id,
    operatorName: user.name,
    operatorEmail: user.email,
    details: 'Sessão iniciada com sucesso.',
    status: 'success',
  });

  const token = createSessionToken(user);
  res.json({
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      active: user.active,
      createdAt: user.createdAt,
    },
  });
});

app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  if (req.auth?.jti) {
    revokedTokens.add(req.auth.jti);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({ user: req.currentUser });
});

// ---------------- USERS & RBAC ROUTES ----------------

app.get('/api/users', requireAuth, requireRole(['admin']), (_req: AuthenticatedRequest, res: Response) => {
  const db = loadDb();
  res.json({
    users: db.users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      active: u.active,
      createdAt: u.createdAt,
    })),
  });
});

const createUserSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email().max(160),
  password: z.string().min(8).max(128),
  role: z.enum(['admin', 'operator', 'auditor']),
});

app.post('/api/users', requireAuth, requireRole(['admin']), (req: AuthenticatedRequest, res: Response) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados de usuário inválidos. Senha mínima de 8 caracteres.' });
    return;
  }
  const db = loadDb();
  const email = parsed.data.email.trim().toLowerCase();
  if (db.users.some((u) => u.email === email)) {
    res.status(409).json({ error: 'Já existe um usuário cadastrado com este e-mail.' });
    return;
  }
  const newUser = {
    id: crypto.randomUUID(),
    name: parsed.data.name.trim(),
    email,
    role: parsed.data.role,
    active: true,
    createdAt: new Date().toISOString(),
    passwordHash: hashPassword(parsed.data.password),
  };
  db.users.push(newUser);
  saveDb(db);

  res.status(201).json({
    user: {
      id: newUser.id,
      name: newUser.name,
      email: newUser.email,
      role: newUser.role,
      active: newUser.active,
      createdAt: newUser.createdAt,
    },
  });
});

const updateUserSchema = z.object({
  role: z.enum(['admin', 'operator', 'auditor']).optional(),
  active: z.boolean().optional(),
});

app.patch('/api/users/:id', requireAuth, requireRole(['admin']), (req: AuthenticatedRequest, res: Response) => {
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Parâmetros de atualização inválidos.' });
    return;
  }
  const db = loadDb();
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Usuário não encontrado.' });
    return;
  }
  if (target.id === req.currentUser!.id && parsed.data.active === false) {
    res.status(400).json({ error: 'Você não pode desativar sua própria conta.' });
    return;
  }
  if (parsed.data.role) target.role = parsed.data.role;
  if (typeof parsed.data.active === 'boolean') target.active = parsed.data.active;
  saveDb(db);

  res.json({
    user: {
      id: target.id,
      name: target.name,
      email: target.email,
      role: target.role,
      active: target.active,
      createdAt: target.createdAt,
    },
  });
});

// ---------------- CENTRALIZED CERTIFICATES VAULT (MODALIDADE B) ----------------

app.get('/api/certificates', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const db = loadDb();
  const user = req.currentUser!;

  const visible = db.certificates
    .filter((c) => {
      if (user.role === 'admin' || user.role === 'auditor') return true;
      return c.metadata.allowedUserIds?.includes(user.id);
    })
    .map((c) => ({
      ...c.metadata,
      status: computeCertificateStatus(new Date(c.metadata.validFrom), new Date(c.metadata.validTo)),
    }));

  res.json({
    certificates: visible,
    vaultMasterKeyConfigured: isVaultMasterKeyConfigured(),
  });
});

const importCertSchema = z.object({
  pfxBase64: z.string().min(32),
  password: z.string().min(1).max(256),
  alias: z.string().max(120).optional(),
  replaceId: z.string().optional(),
});

app.post('/api/certificates', requireAuth, requireRole(['admin', 'operator']), (req: AuthenticatedRequest, res: Response) => {
  const parsedBody = importCertSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({ error: 'Informe o arquivo .PFX/.P12 e a senha do certificado.' });
    return;
  }

  const pfxBytes = new Uint8Array(Buffer.from(parsedBody.data.pfxBase64, 'base64'));
  let parsedBundle;
  try {
    parsedBundle = parsePfxCertificate(pfxBytes, parsedBody.data.password);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Falha ao validar certificado A1.';
    res.status(400).json({ error: msg });
    return;
  }

  const db = loadDb();
  const user = req.currentUser!;

  const encryptedSecret = encryptVaultSecret(
    JSON.stringify({
      privateKeyPem: parsedBundle.privateKeyPem,
      certificatePem: parsedBundle.certificatePem,
      chainPems: parsedBundle.chainPems,
    })
  );

  // Never store the certificate password anywhere!
  if (parsedBody.data.replaceId) {
    const existingIdx = db.certificates.findIndex((c) => c.metadata.id === parsedBody.data.replaceId);
    if (existingIdx === -1) {
      res.status(404).json({ error: 'Certificado a substituir não encontrado.' });
      return;
    }
    const existing = db.certificates[existingIdx];
    if (user.role !== 'admin' && existing.metadata.ownerUserId !== user.id) {
      res.status(403).json({ error: 'Sem permissão para substituir este certificado.' });
      return;
    }
    const updatedMeta = buildCertificateMetadata(parsedBundle, 'centralized', parsedBody.data.alias, {
      id: existing.metadata.id,
      ownerUserId: existing.metadata.ownerUserId,
      allowedUserIds: existing.metadata.allowedUserIds,
    });
    db.certificates[existingIdx] = { metadata: updatedMeta, encryptedSecret };
    saveDb(db);

    appendAuditLog({
      action: 'certificate_imported',
      modality: 'centralized',
      operatorId: user.id,
      operatorName: user.name,
      operatorEmail: user.email,
      certificateId: updatedMeta.id,
      certificateHolder: updatedMeta.holderName,
      certificateCpfCnpj: updatedMeta.cpfOrCnpj,
      details: `Certificado centralizado substituído no cofre criptográfico.`,
      status: 'success',
    });

    res.json({ certificate: updatedMeta });
    return;
  }

  const metadata = buildCertificateMetadata(parsedBundle, 'centralized', parsedBody.data.alias, {
    ownerUserId: user.id,
    // Strict access control: only the importing user has access until explicitly granted to others
    allowedUserIds: [user.id],
  });

  db.certificates.push({ metadata, encryptedSecret });
  saveDb(db);

  appendAuditLog({
    action: 'certificate_imported',
    modality: 'centralized',
    operatorId: user.id,
    operatorName: user.name,
    operatorEmail: user.email,
    certificateId: metadata.id,
    certificateHolder: metadata.holderName,
    certificateCpfCnpj: metadata.cpfOrCnpj,
    details: 'Certificado A1 importado e criptografado (AES-256-GCM) no cofre centralizado.',
    status: 'success',
  });

  res.status(201).json({ certificate: metadata });
});

const permissionsSchema = z.object({
  allowedUserIds: z.array(z.string()),
});

app.patch('/api/certificates/:id/permissions', requireAuth, requireRole(['admin']), (req: AuthenticatedRequest, res: Response) => {
  const parsed = permissionsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Lista de usuários autorizados inválida.' });
    return;
  }
  const db = loadDb();
  const cert = db.certificates.find((c) => c.metadata.id === req.params.id);
  if (!cert) {
    res.status(404).json({ error: 'Certificado não encontrado.' });
    return;
  }
  cert.metadata.allowedUserIds = Array.from(new Set(parsed.data.allowedUserIds));
  saveDb(db);

  appendAuditLog({
    action: 'certificate_permissions_updated',
    modality: 'centralized',
    operatorId: req.currentUser!.id,
    operatorName: req.currentUser!.name,
    operatorEmail: req.currentUser!.email,
    certificateId: cert.metadata.id,
    certificateHolder: cert.metadata.holderName,
    certificateCpfCnpj: cert.metadata.cpfOrCnpj,
    details: `Permissões de acesso atualizadas (${cert.metadata.allowedUserIds.length} usuário(s) autorizado(s)).`,
    status: 'success',
  });

  res.json({ certificate: cert.metadata });
});

app.delete('/api/certificates/:id', requireAuth, requireRole(['admin', 'operator']), (req: AuthenticatedRequest, res: Response) => {
  const db = loadDb();
  const idx = db.certificates.findIndex((c) => c.metadata.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Certificado não encontrado.' });
    return;
  }
  const target = db.certificates[idx];
  if (req.currentUser!.role !== 'admin' && target.metadata.ownerUserId !== req.currentUser!.id) {
    res.status(403).json({ error: 'Sem permissão para remover este certificado.' });
    return;
  }
  db.certificates.splice(idx, 1);
  saveDb(db);

  appendAuditLog({
    action: 'certificate_removed',
    modality: 'centralized',
    operatorId: req.currentUser!.id,
    operatorName: req.currentUser!.name,
    operatorEmail: req.currentUser!.email,
    certificateId: target.metadata.id,
    certificateHolder: target.metadata.holderName,
    certificateCpfCnpj: target.metadata.cpfOrCnpj,
    details: 'Certificado centralizado removido do cofre do servidor.',
    status: 'success',
  });

  res.json({ ok: true });
});

// ---------------- SIGNATURE TEMPLATES ROUTES ----------------

app.get('/api/templates', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
  const db = loadDb();
  res.json({ templates: db.templates });
});

const placementSchema = z.object({
  pageMode: z.enum(['specific', 'last', 'first']),
  pageNumber: z.number().int().min(1),
  xNorm: z.number().min(0).max(1),
  yNorm: z.number().min(0).max(1),
  widthNorm: z.number().min(0.05).max(1),
  heightNorm: z.number().min(0.03).max(1),
  invisible: z.boolean(),
  reason: z.string().max(240),
  location: z.string().max(120),
  style: z.object({
    showCpfCnpj: z.boolean(),
    showDateTime: z.boolean(),
    showCertificateInfo: z.boolean(),
    borderColorHex: z.string().max(16),
    accentColorHex: z.string().max(16),
  }),
});

const templateSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(300).default(''),
  placement: placementSchema,
});

app.post('/api/templates', requireAuth, requireRole(['admin', 'operator']), (req: AuthenticatedRequest, res: Response) => {
  const parsed = templateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados do modelo de assinatura inválidos.' });
    return;
  }
  const db = loadDb();
  const now = new Date().toISOString();
  const tpl: SignatureTemplate = {
    id: crypto.randomUUID(),
    name: parsed.data.name.trim(),
    description: parsed.data.description.trim(),
    placement: parsed.data.placement,
    createdAt: now,
    updatedAt: now,
  };
  db.templates.push(tpl);
  saveDb(db);
  res.status(201).json({ template: tpl });
});

app.put('/api/templates/:id', requireAuth, requireRole(['admin', 'operator']), (req: AuthenticatedRequest, res: Response) => {
  const parsed = templateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados do modelo inválidos.' });
    return;
  }
  const db = loadDb();
  const existing = db.templates.find((t) => t.id === req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Modelo não encontrado.' });
    return;
  }
  existing.name = parsed.data.name.trim();
  existing.description = parsed.data.description.trim();
  existing.placement = parsed.data.placement;
  existing.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json({ template: existing });
});

app.delete('/api/templates/:id', requireAuth, requireRole(['admin', 'operator']), (req: AuthenticatedRequest, res: Response) => {
  const db = loadDb();
  const idx = db.templates.findIndex((t) => t.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Modelo não encontrado.' });
    return;
  }
  db.templates.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

// ---------------- CENTRALIZED BATCH SIGNING & ASYNC WORKER ----------------

const centralizedBatchSchema = z.object({
  certificateId: z.string().min(1),
  mode: z.enum(['individual', 'standardized', 'template']),
  authorized: z.literal(true),
  operatorPassword: z.string().optional(),
  documents: z
    .array(
      z.object({
        documentId: z.string().min(1),
        fileName: z.string().min(1).max(240),
        pdfBase64: z.string().min(10),
        placement: placementSchema,
      })
    )
    .min(1)
    .max(50),
});

const activeJobPlacements = new Map<string, Map<string, SignaturePlacement>>();

async function executeCentralizedBatch(batchId: string): Promise<void> {
  const db = loadDb();
  const job = db.batches.find((b) => b.id === batchId);
  if (!job) return;

  const certRecord = db.certificates.find((c) => c.metadata.id === job.certificateId);
  if (!certRecord) {
    job.status = 'completed_with_errors';
    job.completedAt = new Date().toISOString();
    for (const item of job.items) {
      if (item.status === 'pending') {
        item.status = 'failed';
        item.errorMessage = 'Certificado centralizado não localizado no cofre.';
        job.failedCount++;
        job.processedCount++;
      }
    }
    saveDb(db);
    return;
  }

  let decryptedBundle: { privateKeyPem: string; certificatePem: string; chainPems: string[] };
  try {
    const rawJson = decryptVaultSecret(certRecord.encryptedSecret);
    decryptedBundle = JSON.parse(rawJson);
  } catch {
    job.status = 'completed_with_errors';
    job.completedAt = new Date().toISOString();
    for (const item of job.items) {
      if (item.status === 'pending') {
        item.status = 'failed';
        item.errorMessage =
          'Não foi possível descriptografar o cofre do certificado (verifique VAULT_MASTER_KEY).';
        job.failedCount++;
        job.processedCount++;
      }
    }
    saveDb(db);
    return;
  }

  job.status = 'running';
  saveDb(db);

  const placementsMap = activeJobPlacements.get(batchId);

  for (const item of job.items) {
    if (item.status === 'signed') continue;

    item.status = 'processing';
    saveDb(db);

    try {
      const origPath = resolveConfinedTempFile(batchId, `${item.documentId}_orig`);
      if (!fs.existsSync(origPath)) {
        throw new Error('Arquivo original temporário não encontrado para processamento.');
      }
      const origBytes = new Uint8Array(fs.readFileSync(origPath));
      const placement = placementsMap?.get(item.documentId);
      if (!placement) {
        throw new Error('Configuração de posicionamento da assinatura ausente.');
      }

      const result = await signPdfWithA1({
        pdfBytes: origBytes,
        privateKeyPem: decryptedBundle.privateKeyPem,
        certificatePem: decryptedBundle.certificatePem,
        chainPems: decryptedBundle.chainPems,
        certificateMeta: certRecord.metadata,
        placement,
      });

      const signedOutPath = resolveConfinedTempFile(batchId, item.documentId);
      fs.writeFileSync(signedOutPath, result.signedBytes, { mode: 0o600 });

      item.status = 'signed';
      item.signedAt = result.signedAt;
      item.sha256Signed = result.sha256Signed;
      item.errorMessage = undefined;
      job.successCount++;
      job.processedCount++;

      appendAuditLog({
        action: 'document_signed',
        modality: 'centralized',
        operatorId: job.operatorId,
        operatorName: job.operatorName,
        operatorEmail: job.operatorEmail,
        certificateId: certRecord.metadata.id,
        certificateHolder: certRecord.metadata.holderName,
        certificateCpfCnpj: certRecord.metadata.cpfOrCnpj,
        documentName: item.originalFileName,
        sha256Original: item.sha256Original,
        sha256Signed: result.sha256Signed,
        details: `Assinatura PAdES concluída com certificado centralizado (${item.signedFileName}).`,
        status: 'success',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro desconhecido ao assinar documento.';
      item.status = 'failed';
      item.errorMessage = msg;
      job.failedCount++;
      job.processedCount++;

      appendAuditLog({
        action: 'sign_failed',
        modality: 'centralized',
        operatorId: job.operatorId,
        operatorName: job.operatorName,
        operatorEmail: job.operatorEmail,
        certificateId: certRecord.metadata.id,
        certificateHolder: certRecord.metadata.holderName,
        certificateCpfCnpj: certRecord.metadata.cpfOrCnpj,
        documentName: item.originalFileName,
        sha256Original: item.sha256Original,
        details: `Falha na assinatura PAdES: ${msg}`,
        status: 'error',
      });
    }

    saveDb(db);
  }

  job.status = job.failedCount > 0 ? 'completed_with_errors' : 'completed';
  job.completedAt = new Date().toISOString();
  saveDb(db);

  appendAuditLog({
    action: 'batch_completed',
    modality: 'centralized',
    operatorId: job.operatorId,
    operatorName: job.operatorName,
    operatorEmail: job.operatorEmail,
    certificateId: certRecord.metadata.id,
    certificateHolder: certRecord.metadata.holderName,
    certificateCpfCnpj: certRecord.metadata.cpfOrCnpj,
    details: `Lote concluído: ${job.successCount} assinado(s), ${job.failedCount} falha(s).`,
    status: job.failedCount > 0 ? 'warning' : 'success',
  });
}

app.post('/api/batches/centralized', requireAuth, requireRole(['admin', 'operator']), (req: AuthenticatedRequest, res: Response) => {
  const parsed = centralizedBatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Requisição de assinatura em lote inválida ou não autorizada.' });
    return;
  }

  const db = loadDb();
  const user = req.currentUser!;
  const userRecord = db.users.find((u) => u.id === user.id);
  if (!userRecord) {
    res.status(401).json({ error: 'Operador não localizado.' });
    return;
  }

  if (db.settings.requireReauthForCentralizedSign && userRecord.passwordHash) {
    const pass = parsed.data.operatorPassword || '';
    const envAdminPass = process.env.ADMIN_BOOTSTRAP_PASSWORD?.trim();
    const envMatch = Boolean(user.role === 'admin' && envAdminPass && pass === envAdminPass);
    if (!envMatch && !verifyPassword(pass, userRecord.passwordHash)) {
      res.status(403).json({
        error: 'Autorização expressa recusada: senha do operador incorreta.',
      });
      return;
    }
  }

  const certRecord = db.certificates.find((c) => c.metadata.id === parsed.data.certificateId);
  if (!certRecord) {
    res.status(404).json({ error: 'Certificado centralizado não encontrado.' });
    return;
  }

  if (!certRecord.metadata.allowedUserIds?.includes(user.id)) {
    res.status(403).json({
      error: 'Você não possui autorização explícita para utilizar este certificado centralizado.',
    });
    return;
  }

  const certStatus = computeCertificateStatus(
    new Date(certRecord.metadata.validFrom),
    new Date(certRecord.metadata.validTo)
  );
  if (certStatus !== 'valid') {
    res.status(400).json({
      error: 'O certificado centralizado está expirado ou fora da vigência.',
    });
    return;
  }

  if (parsed.data.documents.length > db.settings.maxBatchFiles) {
    res.status(400).json({
      error: `Limite máximo de ${db.settings.maxBatchFiles} arquivos por lote excedido.`,
    });
    return;
  }

  const batchId = crypto.randomUUID();
  const placementMap = new Map<string, SignaturePlacement>();
  const items: BatchDocumentResult[] = [];

  for (const doc of parsed.data.documents) {
    const bytes = new Uint8Array(Buffer.from(doc.pdfBase64, 'base64'));
    const header = String.fromCharCode(...bytes.subarray(0, 5));
    const maxBytes = db.settings.maxFileSizeMb * 1024 * 1024;

    const sha256Original = computeSha256HexSync(bytes);
    const idempotencyKey = `${sha256Original}:${certRecord.metadata.id}:${JSON.stringify(doc.placement)}`;
    const baseName = path.basename(doc.fileName).replace(/\.pdf$/i, '');
    const signedFileName = `${baseName}_assinado.pdf`;

    if (header !== '%PDF-' || bytes.length > maxBytes) {
      items.push({
        documentId: doc.documentId,
        originalFileName: path.basename(doc.fileName),
        signedFileName,
        holderName: certRecord.metadata.holderName,
        cpfOrCnpj: certRecord.metadata.cpfOrCnpj,
        operatorName: user.name,
        operatorEmail: user.email,
        signedAt: null,
        status: 'failed',
        errorMessage:
          header !== '%PDF-'
            ? 'Arquivo rejeitado: cabeçalho PDF inválido.'
            : `Arquivo excede ${db.settings.maxFileSizeMb} MB.`,
        sha256Original,
        idempotencyKey,
      });
      continue;
    }

    // Duplicate prevention check against active/completed batches for same idempotencyKey
    const duplicate = db.batches.some((b) =>
      b.items.some((it) => it.idempotencyKey === idempotencyKey && it.status === 'signed')
    );
    if (duplicate) {
      items.push({
        documentId: doc.documentId,
        originalFileName: path.basename(doc.fileName),
        signedFileName,
        holderName: certRecord.metadata.holderName,
        cpfOrCnpj: certRecord.metadata.cpfOrCnpj,
        operatorName: user.name,
        operatorEmail: user.email,
        signedAt: null,
        status: 'failed',
        errorMessage: 'Assinatura duplicada bloqueada: este documento já foi assinado com a mesma configuração.',
        sha256Original,
        idempotencyKey,
      });
      continue;
    }

    const origPath = resolveConfinedTempFile(batchId, `${doc.documentId}_orig`);
    fs.writeFileSync(origPath, bytes, { mode: 0o600 });
    placementMap.set(doc.documentId, doc.placement);

    items.push({
      documentId: doc.documentId,
      originalFileName: path.basename(doc.fileName),
      signedFileName,
      holderName: certRecord.metadata.holderName,
      cpfOrCnpj: certRecord.metadata.cpfOrCnpj,
      operatorName: user.name,
      operatorEmail: user.email,
      signedAt: null,
      status: 'pending',
      sha256Original,
      idempotencyKey,
    });
  }

  activeJobPlacements.set(batchId, placementMap);

  const preFailed = items.filter((i) => i.status === 'failed').length;
  const newJob: BatchJob = {
    id: batchId,
    createdAt: new Date().toISOString(),
    completedAt: null,
    modality: 'centralized',
    certificateId: certRecord.metadata.id,
    certificateHolder: certRecord.metadata.holderName,
    operatorId: user.id,
    operatorName: user.name,
    operatorEmail: user.email,
    mode: parsed.data.mode,
    status: 'queued',
    totalCount: items.length,
    processedCount: preFailed,
    successCount: 0,
    failedCount: preFailed,
    items,
  };

  db.batches.unshift(newJob);
  saveDb(db);

  appendAuditLog({
    action: 'batch_started',
    modality: 'centralized',
    operatorId: user.id,
    operatorName: user.name,
    operatorEmail: user.email,
    certificateId: certRecord.metadata.id,
    certificateHolder: certRecord.metadata.holderName,
    certificateCpfCnpj: certRecord.metadata.cpfOrCnpj,
    details: `Lote centralizado iniciado com ${items.length} documento(s).`,
    status: 'success',
  });

  setImmediate(() => {
    void executeCentralizedBatch(batchId);
  });

  res.status(202).json({ batch: newJob });
});

app.get('/api/batches', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const db = loadDb();
  const user = req.currentUser!;
  const list =
    user.role === 'admin' || user.role === 'auditor'
      ? db.batches
      : db.batches.filter((b) => b.operatorId === user.id);
  res.json({ batches: list });
});

app.get('/api/batches/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const db = loadDb();
  const job = db.batches.find((b) => b.id === req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Lote não encontrado.' });
    return;
  }
  if (
    req.currentUser!.role !== 'admin' &&
    req.currentUser!.role !== 'auditor' &&
    job.operatorId !== req.currentUser!.id
  ) {
    res.status(403).json({ error: 'Acesso negado a este lote.' });
    return;
  }
  res.json({ batch: job });
});

app.post('/api/batches/:id/retry-failed', requireAuth, requireRole(['admin', 'operator']), (req: AuthenticatedRequest, res: Response) => {
  const db = loadDb();
  const job = db.batches.find((b) => b.id === req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Lote não encontrado.' });
    return;
  }
  if (req.currentUser!.role !== 'admin' && job.operatorId !== req.currentUser!.id) {
    res.status(403).json({ error: 'Sem permissão para reprocessar este lote.' });
    return;
  }

  let resetCount = 0;
  for (const item of job.items) {
    if (item.status === 'failed' || item.status === 'processing') {
      const origPath = resolveConfinedTempFile(job.id, `${item.documentId}_orig`);
      if (fs.existsSync(origPath)) {
        item.status = 'pending';
        item.errorMessage = undefined;
        resetCount++;
      }
    }
  }

  if (resetCount === 0) {
    res.status(400).json({ error: 'Não há documentos pendentes/com falha recuperáveis neste lote.' });
    return;
  }

  job.status = 'queued';
  job.failedCount = job.items.filter((i) => i.status === 'failed').length;
  job.processedCount = job.items.filter((i) => i.status === 'signed' || i.status === 'failed').length;
  job.completedAt = null;
  saveDb(db);

  setImmediate(() => {
    void executeCentralizedBatch(job.id);
  });

  res.json({ batch: job });
});

app.get('/api/batches/:id/download/:docId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const db = loadDb();
  const job = db.batches.find((b) => b.id === req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Lote não encontrado.' });
    return;
  }
  if (req.currentUser!.role !== 'admin' && job.operatorId !== req.currentUser!.id) {
    res.status(403).json({ error: 'Acesso negado.' });
    return;
  }
  const item = job.items.find((i) => i.documentId === req.params.docId && i.status === 'signed');
  if (!item) {
    res.status(404).json({ error: 'Documento assinado não encontrado.' });
    return;
  }
  const filePath = resolveConfinedTempFile(job.id, item.documentId);
  if (!fs.existsSync(filePath)) {
    res.status(410).json({ error: 'O arquivo temporário já foi removido pela política de limpeza.' });
    return;
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(item.signedFileName)}"`);
  fs.createReadStream(filePath).pipe(res);
});

app.get('/api/batches/:id/download-zip', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const db = loadDb();
  const job = db.batches.find((b) => b.id === req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Lote não encontrado.' });
    return;
  }
  if (req.currentUser!.role !== 'admin' && job.operatorId !== req.currentUser!.id) {
    res.status(403).json({ error: 'Acesso negado.' });
    return;
  }

  const zip = new JSZip();
  let added = 0;
  for (const item of job.items) {
    if (item.status !== 'signed') continue;
    const filePath = resolveConfinedTempFile(job.id, item.documentId);
    if (fs.existsSync(filePath)) {
      zip.file(item.signedFileName, fs.readFileSync(filePath));
      added++;
    }
  }

  if (added === 0) {
    res.status(404).json({ error: 'Nenhum documento assinado disponível para compactação ZIP.' });
    return;
  }

  const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="documentos_assinados_${job.id.slice(0, 8)}.zip"`);
  res.send(zipBuffer);
});

app.delete('/api/batches/:id/temp-files', requireAuth, requireRole(['admin', 'operator']), (req: AuthenticatedRequest, res: Response) => {
  const db = loadDb();
  const job = db.batches.find((b) => b.id === req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Lote não encontrado.' });
    return;
  }
  if (req.currentUser!.role !== 'admin' && job.operatorId !== req.currentUser!.id) {
    res.status(403).json({ error: 'Sem permissão para excluir arquivos temporários deste lote.' });
    return;
  }

  let deleted = 0;
  for (const item of job.items) {
    const signedPath = resolveConfinedTempFile(job.id, item.documentId);
    const origPath = resolveConfinedTempFile(job.id, `${item.documentId}_orig`);
    if (fs.existsSync(signedPath)) {
      fs.unlinkSync(signedPath);
      deleted++;
    }
    if (fs.existsSync(origPath)) {
      fs.unlinkSync(origPath);
      deleted++;
    }
  }

  appendAuditLog({
    action: 'temp_cleanup',
    modality: job.modality,
    operatorId: req.currentUser!.id,
    operatorName: req.currentUser!.name,
    operatorEmail: req.currentUser!.email,
    details: `Exclusão manual de ${deleted} arquivo(s) temporário(s) do lote ${job.id.slice(0, 8)}.`,
    status: 'success',
  });

  res.json({ deleted });
});

// ---------------- AUDIT & SETTINGS ROUTES ----------------

app.get('/api/audit', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const db = loadDb();
  const user = req.currentUser!;
  const logs =
    user.role === 'admin' || user.role === 'auditor'
      ? db.auditLogs
      : db.auditLogs.filter((l) => l.operatorId === user.id);
  res.json({ logs });
});

const localAuditSchema = z.object({
  action: z.enum(['document_signed', 'sign_failed', 'batch_started', 'batch_completed']),
  certificateId: z.string().optional(),
  certificateHolder: z.string().optional(),
  certificateCpfCnpj: z.string().nullable().optional(),
  documentName: z.string().optional(),
  sha256Original: z.string().optional(),
  sha256Signed: z.string().optional(),
  details: z.string().max(400),
  status: z.enum(['success', 'warning', 'error']),
});

app.post('/api/audit/local-sign', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const parsed = localAuditSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Registro de auditoria inválido.' });
    return;
  }
  const user = req.currentUser!;
  const entry = appendAuditLog({
    action: parsed.data.action,
    modality: 'local',
    operatorId: user.id,
    operatorName: user.name,
    operatorEmail: user.email,
    certificateId: parsed.data.certificateId,
    certificateHolder: parsed.data.certificateHolder,
    certificateCpfCnpj: parsed.data.certificateCpfCnpj ?? null,
    documentName: parsed.data.documentName,
    sha256Original: parsed.data.sha256Original,
    sha256Signed: parsed.data.sha256Signed,
    details: parsed.data.details,
    status: parsed.data.status,
  });
  res.status(201).json({ entry });
});

app.get('/api/settings', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
  const db = loadDb();
  res.json({
    settings: db.settings,
    vaultMasterKeyConfigured: isVaultMasterKeyConfigured(),
    tempDirCount: fs.existsSync(TEMP_SIGNED_DIR) ? fs.readdirSync(TEMP_SIGNED_DIR).length : 0,
  });
});

const settingsSchema = z.object({
  tempRetentionHours: z.number().int().min(1).max(720),
  maxBatchFiles: z.number().int().min(1).max(200),
  maxFileSizeMb: z.number().int().min(1).max(100),
  requireReauthForCentralizedSign: z.boolean(),
});

app.put('/api/settings', requireAuth, requireRole(['admin']), (req: AuthenticatedRequest, res: Response) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Configurações inválidas.' });
    return;
  }
  const db = loadDb();
  db.settings = parsed.data;
  saveDb(db);
  res.json({ settings: db.settings });
});

app.post('/api/settings/cleanup-temp', requireAuth, requireRole(['admin']), (req: AuthenticatedRequest, res: Response) => {
  const removed = cleanupExpiredTempFiles(0);
  appendAuditLog({
    action: 'temp_cleanup',
    operatorId: req.currentUser!.id,
    operatorName: req.currentUser!.name,
    operatorEmail: req.currentUser!.email,
    details: `Limpeza global de arquivos temporários executada (${removed} arquivo(s) removido(s)).`,
    status: 'success',
  });
  res.json({ removed });
});

// ---------------- SERVER STARTUP & VITE INTEGRATION ----------------

async function startServer() {
  cleanupExpiredTempFiles();

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Assinaê server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Assinaê server:', err);
  process.exit(1);
});
