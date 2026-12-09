import React, { useState } from 'react';
import JSZip from 'jszip';
import {
  Archive,
  CheckCircle2,
  Download,
  Eye,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  AlertTriangle,
  Clock,
} from 'lucide-react';
import type { BatchDocumentResult, BatchJob } from '../../types/domain';
import {
  deleteBatchTempFiles,
  fetchBatchZipBlob,
  fetchSignedPdfBytes,
  retryFailedBatch,
} from '../authentication/apiClient';
import { PdfCanvasViewer } from '../pdf_viewer/PdfCanvasViewer';
import { inspectPdfSignaturePresence } from '../signature_engine/padesSigner';

interface BatchAndResultsViewsProps {
  mode: 'batch' | 'results';
  batches: BatchJob[];
  selectedBatchId: string | null;
  onSelectBatch: (id: string) => void;
  onRefreshBatches: () => Promise<void>;
  onRetryLocalFailed?: (batchId: string) => void;
  onClearLocalSignedBytes?: (batchId: string) => void;
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const BatchAndResultsViews: React.FC<BatchAndResultsViewsProps> = ({
  mode,
  batches,
  selectedBatchId,
  onSelectBatch,
  onRefreshBatches,
  onRetryLocalFailed,
  onClearLocalSignedBytes,
}) => {
  const activeBatch =
    batches.find((b) => b.id === selectedBatchId) ?? batches[0] ?? null;

  const [previewDoc, setPreviewDoc] = useState<{
    fileName: string;
    bytes: Uint8Array;
    verification: { hasSignature: boolean; byteRangeCount: number; subFilter?: string };
  } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionInfo, setActionInfo] = useState<string | null>(null);

  if (!activeBatch) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <p className="text-sm font-medium text-slate-800">
          {mode === 'batch'
            ? 'Nenhum processamento em lote executado ainda'
            : 'Nenhum resultado de assinatura disponível'}
        </p>
        <p className="text-xs text-slate-500 mt-1">
          Importe documentos PDF, posicione a assinatura e confirme a operação com seu certificado A1.
        </p>
      </div>
    );
  }

  const pendingCount = Math.max(0, activeBatch.totalCount - activeBatch.processedCount);
  const progressPct =
    activeBatch.totalCount > 0
      ? Math.round((activeBatch.processedCount / activeBatch.totalCount) * 100)
      : 0;

  const getItemBytes = async (item: BatchDocumentResult): Promise<Uint8Array> => {
    if (item.signedBytes) return item.signedBytes;
    if (activeBatch.modality === 'centralized') {
      return fetchSignedPdfBytes(activeBatch.id, item.documentId);
    }
    throw new Error('Os bytes assinados deste lote local não estão mais na memória da sessão.');
  };

  const handleDownloadIndividual = async (item: BatchDocumentResult) => {
    setActionError(null);
    setBusyAction(`dl-${item.documentId}`);
    try {
      const bytes = await getItemBytes(item);
      const safe = new Uint8Array(bytes.length);
      safe.set(bytes);
      triggerBlobDownload(new Blob([safe], { type: 'application/pdf' }), item.signedFileName);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Falha ao baixar PDF.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePreviewSigned = async (item: BatchDocumentResult) => {
    setActionError(null);
    setBusyAction(`pv-${item.documentId}`);
    try {
      const bytes = await getItemBytes(item);
      const verification = inspectPdfSignaturePresence(bytes);
      setPreviewDoc({
        fileName: item.signedFileName,
        bytes,
        verification,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Falha ao carregar prévia do PDF assinado.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadZip = async () => {
    setActionError(null);
    setBusyAction('zip');
    try {
      if (activeBatch.modality === 'centralized') {
        const blob = await fetchBatchZipBlob(activeBatch.id);
        triggerBlobDownload(blob, `documentos_assinados_${activeBatch.id.slice(0, 8)}.zip`);
      } else {
        const zip = new JSZip();
        let added = 0;
        for (const item of activeBatch.items) {
          if (item.status === 'signed' && item.signedBytes) {
            zip.file(item.signedFileName, item.signedBytes);
            added++;
          }
        }
        if (added === 0) {
          throw new Error('Nenhum arquivo assinado disponível para compactação ZIP.');
        }
        const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
        triggerBlobDownload(blob, `documentos_assinados_${activeBatch.id.slice(0, 8)}.zip`);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Falha ao gerar arquivo ZIP.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetryFailed = async () => {
    setActionError(null);
    setActionInfo(null);
    setBusyAction('retry');
    try {
      if (activeBatch.modality === 'centralized') {
        await retryFailedBatch(activeBatch.id);
        await onRefreshBatches();
        setActionInfo('Reprocessamento dos documentos com falha iniciado em segundo plano.');
      } else {
        onRetryLocalFailed?.(activeBatch.id);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Falha ao reprocessar.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteTemp = async () => {
    setActionError(null);
    setActionInfo(null);
    setBusyAction('cleanup');
    try {
      if (activeBatch.modality === 'centralized') {
        const res = await deleteBatchTempFiles(activeBatch.id);
        setActionInfo(`${res.deleted} arquivo(s) temporário(s) excluído(s) do servidor.`);
      } else {
        onClearLocalSignedBytes?.(activeBatch.id);
        setActionInfo('Buffers temporários locais liberados da memória.');
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Falha ao excluir temporários.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {mode === 'batch' ? 'Processamento em Lote' : 'Resultados e Download dos PDFs Assinados'}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Operador: <strong className="text-slate-900">{activeBatch.operatorName}</strong> · Titular:{' '}
            <strong className="text-slate-900">{activeBatch.certificateHolder}</strong> ·{' '}
            {activeBatch.modality === 'local' ? 'Modalidade A (Local)' : 'Modalidade B (Centralizado)'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {batches.length > 1 && (
            <select
              value={activeBatch.id}
              onChange={(e) => onSelectBatch(e.target.value)}
              className="min-h-10 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800"
            >
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  Lote {new Date(b.createdAt).toLocaleTimeString('pt-BR')} · {b.successCount}/{b.totalCount}
                </option>
              ))}
            </select>
          )}

          {activeBatch.failedCount > 0 && (
            <button
              type="button"
              disabled={busyAction === 'retry'}
              onClick={() => void handleRetryFailed()}
              className="min-h-10 px-3.5 py-2 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reprocessar Falhas ({activeBatch.failedCount})</span>
            </button>
          )}

          {activeBatch.successCount > 0 && (
            <button
              type="button"
              disabled={busyAction === 'zip'}
              onClick={() => void handleDownloadZip()}
              className="min-h-10 px-4 py-2 bg-[#686e78] hover:bg-[#565b64] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Archive className="w-4 h-4" />
              <span>{busyAction === 'zip' ? 'Gerando ZIP...' : 'Baixar Todos em ZIP'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={busyAction === 'cleanup'}
            onClick={() => void handleDeleteTemp()}
            className="min-h-10 px-3 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Limpar Temporários</span>
          </button>
        </div>
      </div>

      {/* Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Total de Documentos', value: activeBatch.totalCount, color: 'text-slate-900' },
          { label: 'Processados', value: activeBatch.processedCount, color: 'text-[#686e78]' },
          { label: 'Pendentes', value: pendingCount, color: 'text-slate-600' },
          { label: 'Assinados com Sucesso', value: activeBatch.successCount, color: 'text-emerald-700' },
          { label: 'Falhas', value: activeBatch.failedCount, color: 'text-red-700' },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white border border-slate-200 rounded-xl p-4">
            <span className="text-xs text-slate-500 block">{kpi.label}</span>
            <span className={`text-2xl font-bold mt-1 block tabular-nums ${kpi.color}`}>
              {kpi.value}
            </span>
          </div>
        ))}
      </div>

      {/* Progress Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <div className="flex items-center justify-between text-xs text-slate-600 mb-2 tabular-nums">
          <span>
            Status do lote:{' '}
            <strong className="text-slate-900">
              {activeBatch.status === 'running'
                ? 'Processando assinaturas PAdES...'
                : activeBatch.status === 'queued'
                  ? 'Na fila de processamento'
                  : activeBatch.status === 'completed'
                    ? 'Concluído sem erros'
                    : activeBatch.status === 'completed_with_errors'
                      ? 'Concluído com falhas parciais'
                      : 'Interrompido (recuperável)'}
            </strong>
          </span>
          <span className="font-mono font-semibold">{progressPct}%</span>
        </div>
        <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              activeBatch.failedCount > 0 && activeBatch.successCount === 0
                ? 'bg-red-600'
                : 'bg-[#686e78]'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {actionError && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
          <span>{actionError}</span>
        </div>
      )}

      {actionInfo && (
        <div className="p-3.5 rounded-xl bg-[#686e78]/10 border border-[#686e78]/30 text-xs text-slate-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-[#686e78]" />
          <span>{actionInfo}</span>
        </div>
      )}

      {/* Results Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Arquivo Original</th>
                <th className="py-3 px-4">Arquivo Assinado</th>
                <th className="py-3 px-4">Titular do Certificado</th>
                <th className="py-3 px-4">Data / Horário</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {activeBatch.items.map((item) => (
                <tr key={item.documentId} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 text-slate-700 max-w-[180px] truncate" title={item.originalFileName}>
                    {item.originalFileName}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-900 max-w-[200px] truncate" title={item.signedFileName}>
                    {item.status === 'signed' ? item.signedFileName : '—'}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600">
                    <div>{item.holderName}</div>
                    {item.cpfOrCnpj && <div className="text-slate-400 tabular-nums">{item.cpfOrCnpj}</div>}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                    {item.signedAt ? new Date(item.signedAt).toLocaleString('pt-BR') : '—'}
                  </td>
                  <td className="py-3 px-4 text-xs">
                    {item.status === 'signed' && (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Assinado PAdES
                      </span>
                    )}
                    {(item.status === 'pending' || item.status === 'processing') && (
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#686e78]">
                        <Clock className="w-3.5 h-3.5" />
                        {item.status === 'processing' ? 'Assinando...' : 'Pendente'}
                      </span>
                    )}
                    {item.status === 'failed' && (
                      <div className="text-red-700">
                        <span className="inline-flex items-center gap-1 font-semibold">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Falha
                        </span>
                        {item.errorMessage && (
                          <p className="text-[11px] text-red-600 mt-0.5 max-w-xs">{item.errorMessage}</p>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right">
                    {item.status === 'signed' && (
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyAction === `pv-${item.documentId}`}
                          onClick={() => void handlePreviewSigned(item)}
                          className="min-h-9 px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Visualizar</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === `dl-${item.documentId}`}
                          onClick={() => void handleDownloadIndividual(item)}
                          className="min-h-9 px-2.5 py-1.5 bg-[#686e78] hover:bg-[#565b64] text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Baixar</span>
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Signed PDF Preview Modal */}
      {previewDoc && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-6"
        >
          <div className="w-full max-w-5xl bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2.5 min-w-0">
                <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 truncate">{previewDoc.fileName}</h3>
                  <p className="text-xs text-slate-600">
                    {previewDoc.verification.hasSignature
                      ? `Assinatura PKCS#7 /ByteRange detectada (${previewDoc.verification.byteRangeCount} assinatura(s) · SubFilter: ${previewDoc.verification.subFilter ?? 'adbe.pkcs7.detached'})`
                      : 'Estrutura de assinatura não detectada'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="min-h-9 px-3 py-1.5 border border-slate-300 bg-white rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>Fechar</span>
              </button>
            </div>
            <div className="p-3 overflow-auto">
              <PdfCanvasViewer
                pdfBytes={previewDoc.bytes}
                fileName={previewDoc.fileName}
                readOnly
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
