export type UserRole = 'admin' | 'operator' | 'auditor';

export interface UserAccount {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
}

export type CertificateModality = 'local' | 'centralized';

export type CertificateStatus = 'valid' | 'expired' | 'not_yet_valid' | 'invalid';

export interface CertificateMetadata {
  id: string;
  modality: CertificateModality;
  alias: string;
  holderName: string;
  cpfOrCnpj: string | null;
  documentType: 'e-CPF' | 'e-CNPJ' | 'A1' | 'Teste';
  issuerName: string;
  serialNumber: string;
  validFrom: string;
  validTo: string;
  status: CertificateStatus;
  isSelfSigned: boolean;
  fingerprintSha256: string;
  ownerUserId?: string;
  allowedUserIds?: string[];
  createdAt: string;
}

export interface PdfPageDimensions {
  pageNumber: number;
  width: number;
  height: number;
}

export interface ImportedDocument {
  id: string;
  fileName: string;
  fileSize: number;
  sha256Original: string;
  pageCount: number;
  pages: PdfPageDimensions[];
  status: 'ready' | 'invalid' | 'encrypted';
  errorMessage?: string;
  bytes?: Uint8Array;
  serverDocId?: string;
  importedAt: string;
}

export interface SignatureVisualStyle {
  showCpfCnpj: boolean;
  showDateTime: boolean;
  showCertificateInfo: boolean;
  borderColorHex: string;
  accentColorHex: string;
}

export interface SignaturePlacement {
  pageMode: 'specific' | 'last' | 'first';
  pageNumber: number;
  /** Normalized coordinates [0..1] relative to top-left of the rendered page */
  xNorm: number;
  yNorm: number;
  widthNorm: number;
  heightNorm: number;
  invisible: boolean;
  reason: string;
  location: string;
  style: SignatureVisualStyle;
}

export interface SignatureTemplate {
  id: string;
  name: string;
  description: string;
  placement: SignaturePlacement;
  isDefault?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type BatchPositionMode = 'individual' | 'standardized' | 'template';

export type DocumentSignStatus = 'pending' | 'processing' | 'signed' | 'failed';

export interface BatchDocumentResult {
  documentId: string;
  originalFileName: string;
  signedFileName: string;
  holderName: string;
  cpfOrCnpj: string | null;
  operatorName: string;
  operatorEmail: string;
  signedAt: string | null;
  status: DocumentSignStatus;
  errorMessage?: string;
  sha256Original: string;
  sha256Signed?: string;
  signedBytes?: Uint8Array;
  downloadToken?: string;
  idempotencyKey: string;
}

export interface BatchJob {
  id: string;
  createdAt: string;
  completedAt: string | null;
  modality: CertificateModality;
  certificateId: string;
  certificateHolder: string;
  operatorId: string;
  operatorName: string;
  operatorEmail: string;
  mode: BatchPositionMode;
  status: 'queued' | 'running' | 'completed' | 'completed_with_errors' | 'interrupted';
  totalCount: number;
  processedCount: number;
  successCount: number;
  failedCount: number;
  items: BatchDocumentResult[];
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  action:
    | 'login'
    | 'login_failed'
    | 'certificate_imported'
    | 'certificate_removed'
    | 'certificate_permissions_updated'
    | 'document_signed'
    | 'batch_started'
    | 'batch_completed'
    | 'sign_failed'
    | 'temp_cleanup';
  modality?: CertificateModality;
  operatorId: string;
  operatorName: string;
  operatorEmail: string;
  certificateId?: string;
  certificateHolder?: string;
  certificateCpfCnpj?: string | null;
  documentName?: string;
  sha256Original?: string;
  sha256Signed?: string;
  details: string;
  status: 'success' | 'warning' | 'error';
}

export type AppScreen =
  | 'dashboard'
  | 'import'
  | 'queue'
  | 'viewer'
  | 'certificates'
  | 'batch'
  | 'results'
  | 'history'
  | 'settings';
