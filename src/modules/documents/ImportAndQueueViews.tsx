import React, { useRef, useState } from 'react';
import {
  FileUp,
  Trash2,
  Eye,
  AlertTriangle,
  CheckCircle2,
  FilePlus2,
  Lock,
  ArrowRight,
} from 'lucide-react';
import type { ImportedDocument } from '../../types/domain';
import {
  formatFileSize,
  generateSampleContractPdf,
  inspectImportedPdfFile,
} from './pdfHelpers';

interface ImportAndQueueViewsProps {
  mode: 'import' | 'queue';
  documents: ImportedDocument[];
  onAddDocuments: (docs: ImportedDocument[]) => void;
  onRemoveDocument: (id: string) => void;
  onClearAll: () => void;
  onOpenInViewer: (docId: string) => void;
  onProceedToSign: () => void;
}

export const ImportAndQueueViews: React.FC<ImportAndQueueViewsProps> = ({
  mode,
  documents,
  onAddDocuments,
  onRemoveDocument,
  onClearAll,
  onOpenInViewer,
  onProceedToSign,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [draggingOver, setDraggingOver] = useState(false);
  const [importing, setImporting] = useState(false);

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setImporting(true);
    try {
      const inspected = await Promise.all(files.map((f) => inspectImportedPdfFile(f)));
      onAddDocuments(inspected);
    } finally {
      setImporting(false);
    }
  };

  const handleGenerateSample = async () => {
    setImporting(true);
    try {
      const sampleFile = await generateSampleContractPdf();
      const doc = await inspectImportedPdfFile(sampleFile);
      onAddDocuments([doc]);
    } finally {
      setImporting(false);
    }
  };

  const readyDocs = documents.filter((d) => d.status === 'ready');
  const totalBytes = documents.reduce((acc, d) => acc + d.fileSize, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {mode === 'import' ? 'Importação de Documentos PDF' : 'Documentos Selecionados para Assinatura'}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Importe um ou múltiplos arquivos PDF simultaneamente. Arquivos protegidos por senha ou corrompidos são identificados automaticamente.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleGenerateSample()}
            disabled={importing}
            className="min-h-11 px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <FilePlus2 className="w-4 h-4 text-[#686e78]" />
            <span>Gerar PDF de Exemplo</span>
          </button>
          {readyDocs.length > 0 && (
            <button
              type="button"
              onClick={onProceedToSign}
              className="min-h-11 px-4 py-2 bg-[#686e78] hover:bg-[#565b64] text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <span>Posicionar e Assinar ({readyDocs.length})</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDraggingOver(true);
        }}
        onDragLeave={() => setDraggingOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDraggingOver(false);
          if (e.dataTransfer.files?.length) {
            void handleFiles(e.dataTransfer.files);
          }
        }}
        onClick={() => inputRef.current?.click()}
        className={`border-2 border-dashed rounded-xl p-6 sm:p-10 text-center transition-colors cursor-pointer ${
          draggingOver
            ? 'border-[#686e78] bg-[#686e78]/10'
            : 'border-slate-300 bg-white hover:border-[#686e78] hover:bg-slate-50/60'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              void handleFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <div className="mx-auto w-12 h-12 rounded-xl bg-[#686e78]/12 text-[#686e78] flex items-center justify-center mb-3">
          <FileUp className="w-6 h-6" />
        </div>
        <p className="text-sm font-semibold text-slate-900">
          {importing
            ? 'Validando estrutura e SHA-256 dos arquivos...'
            : 'Clique para selecionar PDFs ou arraste os arquivos aqui'}
        </p>
        <p className="text-xs text-slate-500 mt-1">
          Compatível com seleção múltipla em dispositivos móveis (Android/iOS) e desktop · Máximo de 50 MB por arquivo
        </p>
      </div>

      {/* Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-3 px-4 bg-white border border-slate-200 rounded-xl text-xs text-slate-600 tabular-nums">
        <div className="flex flex-wrap items-center gap-3">
          <span>
            Total selecionado: <strong className="text-slate-900">{documents.length}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Válidos para assinatura: <strong className="text-emerald-700">{readyDocs.length}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Volume total: <strong className="text-slate-900">{formatFileSize(totalBytes)}</strong>
          </span>
        </div>
        {documents.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="text-xs font-medium text-red-700 hover:underline cursor-pointer"
          >
            Limpar lista
          </button>
        )}
      </div>

      {/* Document Table */}
      {documents.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <p className="text-sm font-medium text-slate-700">Nenhum documento PDF importado</p>
          <p className="text-xs text-slate-500 mt-1">
            Selecione documentos do seu dispositivo ou gere um contrato de exemplo acima para iniciar.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Documento</th>
                  <th className="py-3 px-4">Páginas</th>
                  <th className="py-3 px-4">Tamanho</th>
                  <th className="py-3 px-4">SHA-256 Original</th>
                  <th className="py-3 px-4">Validação</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {documents.map((doc) => (
                  <tr key={doc.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-medium text-slate-900 max-w-xs truncate" title={doc.fileName}>
                      {doc.fileName}
                    </td>
                    <td className="py-3 px-4 text-slate-600 tabular-nums">
                      {doc.status === 'ready' ? `${doc.pageCount} pág.` : '—'}
                    </td>
                    <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                      {formatFileSize(doc.fileSize)}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">
                      {doc.sha256Original ? `${doc.sha256Original.slice(0, 14)}…` : '—'}
                    </td>
                    <td className="py-3 px-4">
                      {doc.status === 'ready' && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Pronto
                        </span>
                      )}
                      {doc.status === 'encrypted' && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
                          <Lock className="w-3.5 h-3.5" />
                          {doc.errorMessage}
                        </span>
                      )}
                      {doc.status === 'invalid' && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {doc.errorMessage}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        {doc.status === 'ready' && (
                          <button
                            type="button"
                            onClick={() => onOpenInViewer(doc.id)}
                            className="min-h-9 px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Visualizar</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onRemoveDocument(doc.id)}
                          aria-label={`Remover ${doc.fileName}`}
                          className="min-h-9 min-w-9 p-1.5 border border-slate-200 rounded-lg text-slate-500 hover:text-red-700 hover:border-red-200 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
