import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileUp,
  ListChecks,
  FileSearch,
  ShieldCheck,
  Layers,
  Download,
  History,
  Settings,
  LayoutDashboard,
  LogOut,
  Menu,
  X,
  ArrowRight,
} from 'lucide-react';
import type {
  AppScreen,
  BatchDocumentResult,
  BatchJob,
  BatchPositionMode,
  CertificateMetadata,
  ImportedDocument,
  SignaturePlacement,
  SignatureTemplate,
  UserAccount,
} from './types/domain';
import {
  createTemplate,
  fetchBatches,
  fetchBatchById,
  fetchCentralizedCertificates,
  fetchSettings,
  fetchTemplates,
  initDirectSession,
  recordLocalAuditEvent,
  setOnUnauthorized,
  startCentralizedBatch,
} from './modules/authentication/apiClient';
import { ImportAndQueueViews } from './modules/documents/ImportAndQueueViews';
import { buildSignedFileName, inspectImportedPdfFile } from './modules/documents/pdfHelpers';
import { CertificatesManagerView } from './modules/certificates/CertificatesManagerView';
import { listLocalCertificates, unlockLocalCertificate } from './modules/certificates/localVault';
import { SignerStudioView } from './modules/signature_position/SignerStudioView';
import { ConfirmOperationModal } from './modules/batch_processing/ConfirmOperationModal';
import { BatchAndResultsViews } from './modules/batch_processing/BatchAndResultsViews';
import { AuditHistoryView, SettingsView } from './modules/audit/AuditAndSettingsViews';
import { BUILTIN_TEMPLATES, DEFAULT_PLACEMENT } from './modules/signature_templates/defaultTemplates';
import { signPdfWithA1 } from './modules/signature_engine/padesSigner';
import { OfflineIndicator } from './modules/pwa/OfflineIndicator';
import { PWAInstallButton } from './modules/pwa/PWAInstallButton';

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

const SCREEN_TITLES: Record<AppScreen, string> = {
  dashboard: 'Painel Inicial',
  import: 'Importação de Documentos',
  queue: 'Documentos Selecionados',
  viewer: 'Visualizador e Posicionamento',
  certificates: 'Certificados Digitais A1',
  batch: 'Processamento em Lote',
  results: 'Resultados e Download',
  history: 'Histórico de Assinaturas',
  settings: 'Configurações',
};

export default function App() {
  const [user, setUser] = useState<UserAccount | null>(null);
  const [screen, setScreen] = useState<AppScreen>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [documents, setDocuments] = useState<ImportedDocument[]>([]);
  const [activeDocId, setActiveDocId] = useState<string>('');
  const [batchMode, setBatchMode] = useState<BatchPositionMode>('standardized');
  const [sharedPlacement, setSharedPlacement] = useState<SignaturePlacement>(DEFAULT_PLACEMENT);
  const [individualPlacements, setIndividualPlacements] = useState<Record<string, SignaturePlacement>>({});
  const [templates, setTemplates] = useState<SignatureTemplate[]>(BUILTIN_TEMPLATES);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('tpl-last-bottom-right');

  const [selectedCertificate, setSelectedCertificate] = useState<CertificateMetadata | null>(null);
  const [localCertCount, setLocalCertCount] = useState(0);
  const [centralCertCount, setCentralCertCount] = useState(0);

  const [serverBatches, setServerBatches] = useState<BatchJob[]>([]);
  const [localBatches, setLocalBatches] = useState<BatchJob[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [requireReauthForCentralized, setRequireReauthForCentralized] = useState(false);
  const [auditRefreshTrigger, setAuditRefreshTrigger] = useState(0);
  const [sessionError, setSessionError] = useState<string | null>(null);

  // Store last unlocked local bundle only in memory for retry-failed of a local batch if needed
  const [localRetryContexts, setLocalRetryContexts] = useState<
    Map<
      string,
      {
        pin: string;
        placements: Record<string, SignaturePlacement>;
        docs: ImportedDocument[];
      }
    >
  >(new Map());

  const bootstrapSession = useCallback(async () => {
    setSessionError(null);
    try {
      const res = await initDirectSession();
      setUser(res.user);
    } catch (err) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setUser((prev) =>
          prev ?? {
            id: 'offline-local-operator',
            name: 'Operador Offline',
            email: 'local@assinae.app',
            role: 'operator',
            active: true,
            createdAt: new Date().toISOString(),
          }
        );
        return;
      }
      setSessionError(
        err instanceof Error ? err.message : 'Falha ao iniciar sessão no servidor.'
      );
    }
  }, []);

  useEffect(() => {
    void bootstrapSession();
    setOnUnauthorized(() => {
      void bootstrapSession();
    });
    const handleOnline = () => {
      void bootstrapSession();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [bootstrapSession]);

  const loadWorkspaceData = useCallback(async () => {
    if (!user) return;
    let locals: CertificateMetadata[] = [];
    try {
      locals = await listLocalCertificates();
      setLocalCertCount(locals.length);
    } catch {
      // Ignore IndexedDB errors
    }

    try {
      const [tplsRes, batchesRes, centralsRes, settingsRes] = await Promise.allSettled([
        fetchTemplates(),
        fetchBatches(),
        fetchCentralizedCertificates(),
        fetchSettings(),
      ]);

      if (tplsRes.status === 'fulfilled') setTemplates(tplsRes.value);
      if (batchesRes.status === 'fulfilled') setServerBatches(batchesRes.value);
      if (centralsRes.status === 'fulfilled') setCentralCertCount(centralsRes.value.certificates.length);
      if (settingsRes.status === 'fulfilled') {
        setRequireReauthForCentralized(settingsRes.value.settings.requireReauthForCentralizedSign);
      }

      const centralsList = centralsRes.status === 'fulfilled' ? centralsRes.value.certificates : [];
      if (!selectedCertificate) {
        const firstValid =
          locals.find((c) => c.status === 'valid') ??
          centralsList.find((c) => c.status === 'valid') ??
          null;
        if (firstValid) setSelectedCertificate(firstValid);
      }
    } catch {
      // Ignore background sync failures
    }
  }, [user, selectedCertificate]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  // Handle PDF files opened directly with installed PWA (Web App File Handling API)
  useEffect(() => {
    const win = window as Window & {
      launchQueue?: {
        setConsumer: (
          consumer: (launchParams: {
            files?: Array<{ getFile: () => Promise<File> }>;
          }) => void
        ) => void;
      };
    };
    if (!win.launchQueue) return;
    win.launchQueue.setConsumer((launchParams) => {
      const handles = launchParams.files;
      if (!handles || handles.length === 0) return;
      void (async () => {
        const imported: ImportedDocument[] = [];
        for (const handle of handles) {
          try {
            const file = await handle.getFile();
            imported.push(await inspectImportedPdfFile(file));
          } catch {
            // Skip unreadable file handle
          }
        }
        if (imported.length === 0) return;
        setDocuments((prev) => [...prev, ...imported]);
        const firstReady = imported.find((d) => d.status === 'ready');
        if (firstReady) {
          setActiveDocId(firstReady.id);
          setScreen(imported.length === 1 ? 'viewer' : 'queue');
        } else {
          setScreen('queue');
        }
      })();
    });
  }, []);

  // Poll active centralized batches in background even if user navigates away
  useEffect(() => {
    if (!user) return;
    const activeServer = serverBatches.filter(
      (b) => b.status === 'queued' || b.status === 'running'
    );
    if (activeServer.length === 0) return;

    const timer = window.setInterval(() => {
      void Promise.all(activeServer.map((b) => fetchBatchById(b.id)))
        .then((updated) => {
          setServerBatches((prev) =>
            prev.map((old) => updated.find((u) => u.id === old.id) ?? old)
          );
          if (updated.some((u) => u.status === 'completed' || u.status === 'completed_with_errors')) {
            setAuditRefreshTrigger((n) => n + 1);
          }
        })
        .catch(() => {});
    }, 900);

    return () => window.clearInterval(timer);
  }, [user, serverBatches]);

  const allBatches = useMemo(() => {
    return [...localBatches, ...serverBatches].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [localBatches, serverBatches]);

  const readyDocs = useMemo(() => documents.filter((d) => d.status === 'ready'), [documents]);

  const handleAddDocuments = (newDocs: ImportedDocument[]) => {
    setDocuments((prev) => [...prev, ...newDocs]);
    const firstReady = newDocs.find((d) => d.status === 'ready');
    if (firstReady && !activeDocId) {
      setActiveDocId(firstReady.id);
    }
    if (screen === 'import') {
      setScreen('queue');
    }
  };

  const handleRemoveDocument = (id: string) => {
    setDocuments((prev) => prev.filter((d) => d.id !== id));
    if (activeDocId === id) {
      const next = documents.find((d) => d.id !== id && d.status === 'ready');
      setActiveDocId(next?.id ?? '');
    }
  };

  const handleUpdatePlacement = (docId: string, next: SignaturePlacement) => {
    setSelectedTemplateId('');
    if (batchMode === 'individual') {
      setIndividualPlacements((prev) => ({ ...prev, [docId]: next }));
    } else {
      setSharedPlacement(next);
    }
  };

  const handleApplyTemplate = (templateId: string) => {
    setSelectedTemplateId(templateId);
    const tpl = templates.find((t) => t.id === templateId);
    if (!tpl) return;
    setSharedPlacement(tpl.placement);
    if (batchMode === 'individual' && activeDocId) {
      setIndividualPlacements((prev) => ({ ...prev, [activeDocId]: tpl.placement }));
    } else if (readyDocs.length > 1) {
      setBatchMode('template');
    }
  };

  const handleSaveTemplate = async (
    name: string,
    description: string,
    placement: SignaturePlacement
  ) => {
    const created = await createTemplate({ name, description, placement });
    setTemplates((prev) => [...prev, created]);
    setSelectedTemplateId(created.id);
  };

  const getPlacementForDoc = (docId: string): SignaturePlacement => {
    if (batchMode === 'individual') {
      return individualPlacements[docId] ?? sharedPlacement;
    }
    return sharedPlacement;
  };

  const executeLocalBatch = async (
    batchId: string,
    docsToSign: ImportedDocument[],
    placementsByDoc: Record<string, SignaturePlacement>,
    pin: string
  ) => {
    if (!user || !selectedCertificate) return;
    const bundle = await unlockLocalCertificate(selectedCertificate.id, pin);

    const initialItems: BatchDocumentResult[] = docsToSign.map((doc) => ({
      documentId: doc.id,
      originalFileName: doc.fileName,
      signedFileName: buildSignedFileName(doc.fileName),
      holderName: bundle.metadata.holderName,
      cpfOrCnpj: bundle.metadata.cpfOrCnpj,
      operatorName: user.name,
      operatorEmail: user.email,
      signedAt: null,
      status: 'pending',
      sha256Original: doc.sha256Original,
      idempotencyKey: `${doc.sha256Original}:${bundle.metadata.id}`,
    }));

    const newJob: BatchJob = {
      id: batchId,
      createdAt: new Date().toISOString(),
      completedAt: null,
      modality: 'local',
      certificateId: bundle.metadata.id,
      certificateHolder: bundle.metadata.holderName,
      operatorId: user.id,
      operatorName: user.name,
      operatorEmail: user.email,
      mode: batchMode,
      status: 'running',
      totalCount: initialItems.length,
      processedCount: 0,
      successCount: 0,
      failedCount: 0,
      items: initialItems,
    };

    setLocalBatches((prev) => [newJob, ...prev.filter((b) => b.id !== batchId)]);
    setSelectedBatchId(batchId);
    setConfirmOpen(false);
    setScreen('batch');

    void recordLocalAuditEvent({
      action: 'batch_started',
      certificateId: bundle.metadata.id,
      certificateHolder: bundle.metadata.holderName,
      certificateCpfCnpj: bundle.metadata.cpfOrCnpj,
      details: `Lote local iniciado com ${docsToSign.length} documento(s).`,
      status: 'success',
    }).catch(() => {});

    let successCount = 0;
    let failedCount = 0;
    const updatedItems = [...initialItems];

    for (let i = 0; i < docsToSign.length; i++) {
      const doc = docsToSign[i];
      updatedItems[i] = { ...updatedItems[i], status: 'processing' };
      setLocalBatches((prev) =>
        prev.map((b) => (b.id === batchId ? { ...b, items: [...updatedItems] } : b))
      );

      try {
        if (!doc.bytes) throw new Error('Bytes do documento original indisponíveis.');
        const placement = placementsByDoc[doc.id] ?? sharedPlacement;
        const result = await signPdfWithA1({
          pdfBytes: doc.bytes,
          privateKeyPem: bundle.privateKeyPem,
          certificatePem: bundle.certificatePem,
          chainPems: bundle.chainPems,
          certificateMeta: bundle.metadata,
          placement,
        });

        successCount++;
        updatedItems[i] = {
          ...updatedItems[i],
          status: 'signed',
          signedAt: result.signedAt,
          sha256Signed: result.sha256Signed,
          signedBytes: result.signedBytes,
          errorMessage: undefined,
        };

        void recordLocalAuditEvent({
          action: 'document_signed',
          certificateId: bundle.metadata.id,
          certificateHolder: bundle.metadata.holderName,
          certificateCpfCnpj: bundle.metadata.cpfOrCnpj,
          documentName: doc.fileName,
          sha256Original: doc.sha256Original,
          sha256Signed: result.sha256Signed,
          details: `Assinatura PAdES local concluída (${updatedItems[i].signedFileName}).`,
          status: 'success',
        }).catch(() => {});
      } catch (err) {
        failedCount++;
        const msg = err instanceof Error ? err.message : 'Erro ao assinar documento.';
        updatedItems[i] = {
          ...updatedItems[i],
          status: 'failed',
          errorMessage: msg,
        };

        void recordLocalAuditEvent({
          action: 'sign_failed',
          certificateId: bundle.metadata.id,
          certificateHolder: bundle.metadata.holderName,
          certificateCpfCnpj: bundle.metadata.cpfOrCnpj,
          documentName: doc.fileName,
          sha256Original: doc.sha256Original,
          details: `Falha na assinatura PAdES local: ${msg}`,
          status: 'error',
        }).catch(() => {});
      }

      setLocalBatches((prev) =>
        prev.map((b) =>
          b.id === batchId
            ? {
                ...b,
                processedCount: successCount + failedCount,
                successCount,
                failedCount,
                items: [...updatedItems],
              }
            : b
        )
      );
    }

    setLocalBatches((prev) =>
      prev.map((b) =>
        b.id === batchId
          ? {
              ...b,
              status: failedCount > 0 ? 'completed_with_errors' : 'completed',
              completedAt: new Date().toISOString(),
            }
          : b
      )
    );
    setAuditRefreshTrigger((n) => n + 1);
  };

  const handleConfirmOperation = async (authInput: {
    devicePin?: string;
    operatorPassword?: string;
  }) => {
    if (!selectedCertificate || !user) return;
    const docs = readyDocs;
    if (docs.length === 0) return;

    const placementsByDoc: Record<string, SignaturePlacement> = {};
    for (const d of docs) {
      placementsByDoc[d.id] = getPlacementForDoc(d.id);
    }

    if (selectedCertificate.modality === 'local') {
      const batchId = crypto.randomUUID();
      setLocalRetryContexts((prev) => {
        const next = new Map(prev);
        next.set(batchId, {
          pin: authInput.devicePin ?? '',
          placements: placementsByDoc,
          docs,
        });
        return next;
      });
      await executeLocalBatch(batchId, docs, placementsByDoc, authInput.devicePin ?? '');
      return;
    }

    // Modalidade B (Centralized server processing)
    const job = await startCentralizedBatch({
      certificateId: selectedCertificate.id,
      mode: batchMode,
      authorized: true,
      operatorPassword: authInput.operatorPassword,
      documents: docs.map((d) => ({
        documentId: d.id,
        fileName: d.fileName,
        pdfBase64: bytesToBase64(d.bytes!),
        placement: placementsByDoc[d.id],
      })),
    });

    setServerBatches((prev) => [job, ...prev]);
    setSelectedBatchId(job.id);
    setConfirmOpen(false);
    setScreen('batch');
    setAuditRefreshTrigger((n) => n + 1);
  };

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 text-center">
        {sessionError ? (
          <div className="max-w-sm bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <p className="text-sm font-semibold text-red-700">{sessionError}</p>
            <button
              type="button"
              onClick={() => void bootstrapSession()}
              className="min-h-10 px-4 py-2 bg-[#686e78] hover:bg-[#565b64] text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              Tentar novamente
            </button>
          </div>
        ) : (
          <p className="text-sm text-slate-600">Carregando ambiente Assinaê...</p>
        )}
      </div>
    );
  }

  const navItems: Array<{ id: AppScreen; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }> = [
    { id: 'dashboard', label: 'Painel Inicial', icon: LayoutDashboard },
    { id: 'import', label: 'Importar PDFs', icon: FileUp },
    { id: 'queue', label: 'Selecionados', icon: ListChecks, badge: documents.length || undefined },
    { id: 'viewer', label: 'Visualizar e Posicionar', icon: FileSearch },
    { id: 'certificates', label: 'Certificados A1', icon: ShieldCheck },
    { id: 'batch', label: 'Lote em Andamento', icon: Layers },
    { id: 'results', label: 'Resultados e ZIP', icon: Download },
    { id: 'history', label: 'Histórico', icon: History },
    { id: 'settings', label: 'Configurações', icon: Settings },
  ];

  const handleRenewSession = async () => {
    await bootstrapSession();
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-slate-200">
          <div className="w-8 h-8 rounded-lg bg-[#686e78] text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Assinaê
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = screen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setScreen(item.id)}
                className={`w-full min-h-11 px-3 py-2 rounded-lg text-sm font-medium flex items-center justify-between transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#686e78]/12 text-[#494e56] font-semibold'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#686e78]' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span className="text-xs font-mono text-slate-500 tabular-nums">{item.badge}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 text-xs space-y-2.5">
          <div>
            <div className="font-semibold text-slate-900 truncate">{user.name}</div>
            <div className="text-slate-500 truncate">
              {user.email} · {user.role}
            </div>
          </div>
          <PWAInstallButton variant="full" />
          <button
            type="button"
            onClick={() => void handleRenewSession()}
            className="w-full min-h-10 px-3 py-1.5 border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-100 flex items-center justify-center gap-2 font-medium cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Atualizar Sessão</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-72 max-w-[85vw] bg-white h-full flex flex-col border-r border-slate-200 z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200">
              <span className="font-bold text-slate-900">Assinaê</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = screen === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setScreen(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full min-h-11 px-3 py-2 rounded-lg text-sm font-medium flex items-center gap-3 ${
                      active ? 'bg-[#686e78]/12 text-[#494e56] font-semibold' : 'text-slate-700'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200 text-xs space-y-2">
              <div className="font-semibold text-slate-900">{user.name}</div>
              <PWAInstallButton variant="full" />
              <button
                type="button"
                onClick={() => void handleRenewSession()}
                className="w-full min-h-11 border border-slate-300 rounded-lg font-medium text-slate-700"
              >
                Atualizar Sessão
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0 pb-16 lg:pb-0">
        <OfflineIndicator />
        {/* Top Bar Contract */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-8 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menu"
              className="lg:hidden min-h-10 min-w-10 flex items-center justify-center rounded-lg border border-slate-200 text-slate-700"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-medium text-slate-500 truncate whitespace-nowrap">
              <span className="hidden sm:inline">Assinaê / </span>
              <span className="text-slate-900 font-semibold">{SCREEN_TITLES[screen]}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton variant="compact" />
            <button
              type="button"
              onClick={() => setScreen(readyDocs.length > 0 ? 'viewer' : 'import')}
              className="min-h-10 px-4 py-2 bg-[#686e78] hover:bg-[#565b64] text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {readyDocs.length > 0 ? `Assinar PDFs (${readyDocs.length})` : 'Nova Assinatura'}
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
          {screen === 'dashboard' && (
            <div className="space-y-8">
              <div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  Assinatura Digital de PDF — ICP-Brasil A1
                </h1>
                <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
                  Importe um ou múltiplos documentos PDF, posicione visualmente a assinatura ou escolha o modo invisível e assine criptograficamente no padrão PAdES.
                </p>
              </div>

              {/* KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <span className="text-xs text-slate-500 block">Documentos na Fila</span>
                  <span className="text-2xl font-bold text-slate-900 mt-1 block tabular-nums">
                    {readyDocs.length}
                  </span>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <span className="text-xs text-slate-500 block">Certificados Locais (Mod. A)</span>
                  <span className="text-2xl font-bold text-[#686e78] mt-1 block tabular-nums">
                    {localCertCount}
                  </span>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <span className="text-xs text-slate-500 block">Certificados Servidor (Mod. B)</span>
                  <span className="text-2xl font-bold text-[#686e78] mt-1 block tabular-nums">
                    {centralCertCount}
                  </span>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <span className="text-xs text-slate-500 block">Lotes Executados</span>
                  <span className="text-2xl font-bold text-emerald-700 mt-1 block tabular-nums">
                    {allBatches.length}
                  </span>
                </div>
              </div>

              {/* Linear Workflow Guide */}
              <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Fluxo de Assinatura Digital PAdES
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Siga as etapas abaixo para assinar um documento individual ou múltiplos documentos em lote.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <button
                    type="button"
                    onClick={() => setScreen('import')}
                    className="text-left p-4 rounded-xl border border-slate-200 hover:border-[#686e78] hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-[#686e78]">01. Documentos</div>
                    <div className="text-sm font-semibold text-slate-900 mt-1">Importar Arquivos PDF</div>
                    <p className="text-xs text-slate-600 mt-1">
                      Selecione vários PDFs, valide proteção por senha e confira hashes SHA-256.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setScreen('certificates')}
                    className="text-left p-4 rounded-xl border border-slate-200 hover:border-[#686e78] hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-[#686e78]">02. Certificado A1</div>
                    <div className="text-sm font-semibold text-slate-900 mt-1">Gerenciar .PFX / .P12</div>
                    <p className="text-xs text-slate-600 mt-1">
                      Importe certificados tradicionais no cofre local (Mod. A) ou servidor (Mod. B).
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setScreen(readyDocs.length > 0 ? 'viewer' : 'import')}
                    className="text-left p-4 rounded-xl border border-slate-200 hover:border-[#686e78] hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-[#686e78]">03. Posicionar e Assinar</div>
                    <div className="text-sm font-semibold text-slate-900 mt-1">Visualizador e Lote</div>
                    <p className="text-xs text-slate-600 mt-1">
                      Posicione a assinatura visual ou invisível, autorize e baixe individualmente ou em ZIP.
                    </p>
                  </button>
                </div>
              </section>

              {/* Recent Batches */}
              {allBatches.length > 0 && (
                <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-slate-900">Operações Recentes</h2>
                    <button
                      type="button"
                      onClick={() => setScreen('results')}
                      className="text-xs font-medium text-[#686e78] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>Ver resultados</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100 text-xs">
                    {allBatches.slice(0, 5).map((b) => (
                      <div key={b.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div>
                          <div className="font-semibold text-slate-900">
                            {b.certificateHolder} · {b.totalCount} documento(s)
                          </div>
                          <div className="text-slate-500 tabular-nums">
                            {new Date(b.createdAt).toLocaleString('pt-BR')} ·{' '}
                            {b.modality === 'local' ? 'Modalidade A' : 'Modalidade B'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedBatchId(b.id);
                            setScreen('results');
                          }}
                          className="px-3 py-1.5 border border-slate-200 rounded-lg font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          Abrir ({b.successCount}/{b.totalCount})
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {(screen === 'import' || screen === 'queue') && (
            <ImportAndQueueViews
              mode={screen}
              documents={documents}
              onAddDocuments={handleAddDocuments}
              onRemoveDocument={handleRemoveDocument}
              onClearAll={() => {
                setDocuments([]);
                setActiveDocId('');
              }}
              onOpenInViewer={(id) => {
                setActiveDocId(id);
                setScreen('viewer');
              }}
              onProceedToSign={() => {
                if (!activeDocId && readyDocs[0]) {
                  setActiveDocId(readyDocs[0].id);
                }
                setScreen('viewer');
              }}
            />
          )}

          {screen === 'viewer' && (
            <SignerStudioView
              documents={documents}
              activeDocId={activeDocId}
              onSelectDoc={setActiveDocId}
              batchMode={batchMode}
              onChangeBatchMode={setBatchMode}
              sharedPlacement={sharedPlacement}
              individualPlacements={individualPlacements}
              onUpdatePlacement={handleUpdatePlacement}
              templates={templates}
              selectedTemplateId={selectedTemplateId}
              onApplyTemplate={handleApplyTemplate}
              onSaveTemplate={handleSaveTemplate}
              selectedCertificate={selectedCertificate}
              onOpenCertificates={() => setScreen('certificates')}
              onRequestSignConfirmation={() => setConfirmOpen(true)}
            />
          )}

          {screen === 'certificates' && (
            <CertificatesManagerView
              currentUser={user}
              selectedCertificate={selectedCertificate}
              onSelectCertificate={(cert) => {
                setSelectedCertificate(cert);
                void loadWorkspaceData();
              }}
            />
          )}

          {(screen === 'batch' || screen === 'results') && (
            <BatchAndResultsViews
              mode={screen}
              batches={allBatches}
              selectedBatchId={selectedBatchId}
              onSelectBatch={setSelectedBatchId}
              onRefreshBatches={loadWorkspaceData}
              onRetryLocalFailed={(batchId) => {
                const ctx = localRetryContexts.get(batchId);
                const job = localBatches.find((b) => b.id === batchId);
                if (!ctx || !job) return;
                const failedIds = new Set(
                  job.items.filter((i) => i.status === 'failed').map((i) => i.documentId)
                );
                const docsToRetry = ctx.docs.filter((d) => failedIds.has(d.id));
                if (docsToRetry.length > 0) {
                  void executeLocalBatch(crypto.randomUUID(), docsToRetry, ctx.placements, ctx.pin);
                }
              }}
              onClearLocalSignedBytes={(batchId) => {
                setLocalBatches((prev) =>
                  prev.map((b) =>
                    b.id === batchId
                      ? {
                          ...b,
                          items: b.items.map((it) => ({ ...it, signedBytes: undefined })),
                        }
                      : b
                  )
                );
              }}
            />
          )}

          {screen === 'history' && <AuditHistoryView refreshTrigger={auditRefreshTrigger} />}

          {screen === 'settings' && (
            <SettingsView
              currentUser={user}
              templates={templates}
              onRefreshTemplates={loadWorkspaceData}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Thumb Navigation (<= 15% height) */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 h-14 bg-white border-t border-slate-200 flex items-center justify-around px-1 z-30">
        {[
          { id: 'import' as const, label: 'Importar', icon: FileUp },
          { id: 'viewer' as const, label: 'Posicionar', icon: FileSearch },
          { id: 'certificates' as const, label: 'Certificado', icon: ShieldCheck },
          { id: 'results' as const, label: 'Baixar', icon: Download },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = screen === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setScreen(tab.id)}
              className={`min-h-11 px-2 flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                active ? 'text-[#686e78] font-semibold' : 'text-slate-500'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Confirmation Modal (Screen 8) */}
      {selectedCertificate && (
        <ConfirmOperationModal
          open={confirmOpen}
          onClose={() => setConfirmOpen(false)}
          currentUser={user}
          certificate={selectedCertificate}
          documents={documents}
          batchMode={batchMode}
          requireReauthForCentralized={requireReauthForCentralized}
          onConfirm={handleConfirmOperation}
        />
      )}
    </div>
  );
}
