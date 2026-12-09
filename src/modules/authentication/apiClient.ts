import type {
  AuditLogEntry,
  BatchJob,
  CertificateMetadata,
  SignaturePlacement,
  SignatureTemplate,
  UserAccount,
  UserRole,
} from '../../types/domain';

let inMemoryBearerToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryBearerToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryBearerToken;
}

export function setOnUnauthorized(cb: () => void): void {
  onUnauthorizedCallback = cb;
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryBearerToken) {
    headers.set('Authorization', `Bearer ${inMemoryBearerToken}`);
  }

  const res = await fetch(url, { ...options, headers });
  if (res.status === 401 && inMemoryBearerToken) {
    inMemoryBearerToken = null;
    onUnauthorizedCallback?.();
  }

  if (!res.ok) {
    let errMsg = `Erro na requisição (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) errMsg = data.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(errMsg);
  }

  return res.json() as Promise<T>;
}

export async function fetchBootstrapStatus(): Promise<{
  needsAdminClaim: boolean;
  envBootstrapConfigured: boolean;
  vaultMasterKeyConfigured: boolean;
}> {
  return apiFetch('/api/auth/bootstrap-status');
}

export async function initDirectSession(): Promise<{ token: string; user: UserAccount }> {
  const res = await apiFetch<{ token: string; user: UserAccount }>('/api/auth/auto-session', {
    method: 'POST',
  });
  setAuthToken(res.token);
  return res;
}

export async function claimInitialAdmin(payload: {
  name: string;
  email: string;
  password: string;
}): Promise<{ token: string; user: UserAccount }> {
  const res = await apiFetch<{ token: string; user: UserAccount }>('/api/auth/claim-admin', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setAuthToken(res.token);
  return res;
}

export async function loginAccount(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; user: UserAccount }> {
  const res = await apiFetch<{ token: string; user: UserAccount }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setAuthToken(res.token);
  return res;
}

export async function logoutAccount(): Promise<void> {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } finally {
    setAuthToken(null);
  }
}

export async function fetchUsers(): Promise<UserAccount[]> {
  const res = await apiFetch<{ users: UserAccount[] }>('/api/users');
  return res.users;
}

export async function createUserAccount(payload: {
  name: string;
  email: string;
  password: string;
  role: UserRole;
}): Promise<UserAccount> {
  const res = await apiFetch<{ user: UserAccount }>('/api/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.user;
}

export async function updateUserAccount(
  id: string,
  payload: { role?: UserRole; active?: boolean }
): Promise<UserAccount> {
  const res = await apiFetch<{ user: UserAccount }>(`/api/users/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return res.user;
}

export async function fetchCentralizedCertificates(): Promise<{
  certificates: CertificateMetadata[];
  vaultMasterKeyConfigured: boolean;
}> {
  return apiFetch('/api/certificates');
}

export async function importCentralizedCertificate(payload: {
  pfxBase64: string;
  password: string;
  alias?: string;
  replaceId?: string;
}): Promise<CertificateMetadata> {
  const res = await apiFetch<{ certificate: CertificateMetadata }>('/api/certificates', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.certificate;
}

export async function updateCentralizedCertificatePermissions(
  id: string,
  allowedUserIds: string[]
): Promise<CertificateMetadata> {
  const res = await apiFetch<{ certificate: CertificateMetadata }>(
    `/api/certificates/${id}/permissions`,
    {
      method: 'PATCH',
      body: JSON.stringify({ allowedUserIds }),
    }
  );
  return res.certificate;
}

export async function deleteCentralizedCertificate(id: string): Promise<void> {
  await apiFetch(`/api/certificates/${id}`, { method: 'DELETE' });
}

export async function fetchTemplates(): Promise<SignatureTemplate[]> {
  const res = await apiFetch<{ templates: SignatureTemplate[] }>('/api/templates');
  return res.templates;
}

export async function createTemplate(payload: {
  name: string;
  description: string;
  placement: SignaturePlacement;
}): Promise<SignatureTemplate> {
  const res = await apiFetch<{ template: SignatureTemplate }>('/api/templates', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.template;
}

export async function updateTemplate(
  id: string,
  payload: { name: string; description: string; placement: SignaturePlacement }
): Promise<SignatureTemplate> {
  const res = await apiFetch<{ template: SignatureTemplate }>(`/api/templates/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return res.template;
}

export async function deleteTemplate(id: string): Promise<void> {
  await apiFetch(`/api/templates/${id}`, { method: 'DELETE' });
}

export async function startCentralizedBatch(payload: {
  certificateId: string;
  mode: 'individual' | 'standardized' | 'template';
  authorized: true;
  operatorPassword?: string;
  documents: Array<{
    documentId: string;
    fileName: string;
    pdfBase64: string;
    placement: SignaturePlacement;
  }>;
}): Promise<BatchJob> {
  const res = await apiFetch<{ batch: BatchJob }>('/api/batches/centralized', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.batch;
}

export async function fetchBatches(): Promise<BatchJob[]> {
  const res = await apiFetch<{ batches: BatchJob[] }>('/api/batches');
  return res.batches;
}

export async function fetchBatchById(id: string): Promise<BatchJob> {
  const res = await apiFetch<{ batch: BatchJob }>(`/api/batches/${id}`);
  return res.batch;
}

export async function retryFailedBatch(id: string): Promise<BatchJob> {
  const res = await apiFetch<{ batch: BatchJob }>(`/api/batches/${id}/retry-failed`, {
    method: 'POST',
  });
  return res.batch;
}

export async function deleteBatchTempFiles(id: string): Promise<{ deleted: number }> {
  return apiFetch(`/api/batches/${id}/temp-files`, { method: 'DELETE' });
}

export async function fetchSignedPdfBytes(batchId: string, docId: string): Promise<Uint8Array> {
  const headers = new Headers();
  if (inMemoryBearerToken) {
    headers.set('Authorization', `Bearer ${inMemoryBearerToken}`);
  }
  const res = await fetch(`/api/batches/${batchId}/download/${docId}`, { headers });
  if (!res.ok) {
    let msg = 'Falha ao baixar documento assinado.';
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return new Uint8Array(await res.arrayBuffer());
}

export async function fetchBatchZipBlob(batchId: string): Promise<Blob> {
  const headers = new Headers();
  if (inMemoryBearerToken) {
    headers.set('Authorization', `Bearer ${inMemoryBearerToken}`);
  }
  const res = await fetch(`/api/batches/${batchId}/download-zip`, { headers });
  if (!res.ok) {
    let msg = 'Falha ao gerar arquivo ZIP.';
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.blob();
}

export async function fetchAuditLogs(): Promise<AuditLogEntry[]> {
  const res = await apiFetch<{ logs: AuditLogEntry[] }>('/api/audit');
  return res.logs;
}

export async function recordLocalAuditEvent(payload: {
  action: 'document_signed' | 'sign_failed' | 'batch_started' | 'batch_completed';
  certificateId?: string;
  certificateHolder?: string;
  certificateCpfCnpj?: string | null;
  documentName?: string;
  sha256Original?: string;
  sha256Signed?: string;
  details: string;
  status: 'success' | 'warning' | 'error';
}): Promise<void> {
  await apiFetch('/api/audit/local-sign', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchSettings(): Promise<{
  settings: {
    tempRetentionHours: number;
    maxBatchFiles: number;
    maxFileSizeMb: number;
    requireReauthForCentralizedSign: boolean;
  };
  vaultMasterKeyConfigured: boolean;
  tempDirCount: number;
}> {
  return apiFetch('/api/settings');
}

export async function updateSettings(payload: {
  tempRetentionHours: number;
  maxBatchFiles: number;
  maxFileSizeMb: number;
  requireReauthForCentralizedSign: boolean;
}): Promise<void> {
  await apiFetch('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function triggerGlobalTempCleanup(): Promise<{ removed: number }> {
  return apiFetch('/api/settings/cleanup-temp', { method: 'POST' });
}
