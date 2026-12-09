import React, { useEffect, useState } from 'react';
import {
  BookmarkPlus,
  CheckCircle2,
  EyeOff,
  FileCheck2,
  Layers,
  Lock,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import type {
  BatchPositionMode,
  CertificateMetadata,
  ImportedDocument,
  SignaturePlacement,
  SignatureTemplate,
} from '../../types/domain';
import { PdfCanvasViewer } from '../pdf_viewer/PdfCanvasViewer';
import { DEFAULT_PLACEMENT, resolveEffectivePageNumber } from '../signature_templates/defaultTemplates';
import {
  MAX_SIG_HEIGHT_NORM,
  MAX_SIG_WIDTH_NORM,
  MIN_SIG_HEIGHT_NORM,
  MIN_SIG_WIDTH_NORM,
} from './signatureLayout';

interface NumericPercentInputProps {
  label: string;
  valuePct: number;
  minPct: number;
  maxPct: number;
  unitHint?: string;
  onCommitPct: (nextPct: number) => void;
}

const NumericPercentInput: React.FC<NumericPercentInputProps> = ({
  label,
  valuePct,
  minPct,
  maxPct,
  unitHint,
  onCommitPct,
}) => {
  const [draft, setDraft] = useState(valuePct.toFixed(1));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(valuePct.toFixed(1));
    }
  }, [valuePct, focused]);

  const commitValue = (raw: string) => {
    const parsed = Number.parseFloat(raw.replace(',', '.'));
    if (!Number.isFinite(parsed)) {
      setDraft(valuePct.toFixed(1));
      return;
    }
    const clamped = Math.min(Math.max(parsed, minPct), maxPct);
    onCommitPct(clamped);
    setDraft(clamped.toFixed(1));
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-1 mb-1">
        <label className="text-[11px] font-medium text-slate-700 truncate">{label}</label>
        {unitHint && (
          <span className="text-[10px] font-mono text-slate-400 tabular-nums shrink-0">
            {unitHint}
          </span>
        )}
      </div>
      <div className="relative">
        <input
          type="number"
          step={0.5}
          min={minPct}
          max={maxPct}
          value={draft}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            const val = e.target.value;
            setDraft(val);
            const parsed = Number.parseFloat(val.replace(',', '.'));
            if (Number.isFinite(parsed) && parsed >= minPct && parsed <= maxPct) {
              onCommitPct(parsed);
            }
          }}
          onBlur={() => {
            setFocused(false);
            commitValue(draft);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitValue(draft);
              (e.target as HTMLInputElement).blur();
            }
          }}
          className="w-full min-h-9 px-2.5 pr-6 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#686e78]"
        />
        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-mono text-slate-400 pointer-events-none">
          %
        </span>
      </div>
    </div>
  );
};

interface SignerStudioViewProps {
  documents: ImportedDocument[];
  activeDocId: string;
  onSelectDoc: (docId: string) => void;
  batchMode: BatchPositionMode;
  onChangeBatchMode: (mode: BatchPositionMode) => void;
  sharedPlacement: SignaturePlacement;
  individualPlacements: Record<string, SignaturePlacement>;
  onUpdatePlacement: (docId: string, next: SignaturePlacement) => void;
  templates: SignatureTemplate[];
  selectedTemplateId: string;
  onApplyTemplate: (templateId: string) => void;
  onSaveTemplate: (name: string, description: string, placement: SignaturePlacement) => Promise<void>;
  selectedCertificate: CertificateMetadata | null;
  onOpenCertificates: () => void;
  onRequestSignConfirmation: () => void;
}

export const SignerStudioView: React.FC<SignerStudioViewProps> = ({
  documents,
  activeDocId,
  onSelectDoc,
  batchMode,
  onChangeBatchMode,
  sharedPlacement,
  individualPlacements,
  onUpdatePlacement,
  templates,
  selectedTemplateId,
  onApplyTemplate,
  onSaveTemplate,
  selectedCertificate,
  onOpenCertificates,
  onRequestSignConfirmation,
}) => {
  const readyDocs = documents.filter((d) => d.status === 'ready' && d.bytes);
  const activeDoc = readyDocs.find((d) => d.id === activeDocId) ?? readyDocs[0];

  const [savingTpl, setSavingTpl] = useState(false);
  const [tplName, setTplName] = useState('');
  const [showSaveTpl, setShowSaveTpl] = useState(false);
  const [lockAspectRatio, setLockAspectRatio] = useState(false);

  if (!activeDoc || !activeDoc.bytes) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <p className="text-sm font-medium text-slate-800">
          Nenhum documento PDF válido carregado para visualização.
        </p>
        <p className="text-xs text-slate-500 mt-1">
          Importe ao menos um arquivo PDF válido para posicionar e assinar.
        </p>
      </div>
    );
  }

  const currentPlacement =
    batchMode === 'individual'
      ? individualPlacements[activeDoc.id] ?? sharedPlacement
      : sharedPlacement;

  const updateCurrentPlacement = (next: SignaturePlacement) => {
    onUpdatePlacement(activeDoc.id, next);
  };

  const handleSaveNewTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim()) return;
    setSavingTpl(true);
    try {
      await onSaveTemplate(
        tplName.trim(),
        'Modelo salvo diretamente pelo posicionador visual',
        currentPlacement
      );
      setTplName('');
      setShowSaveTpl(false);
    } finally {
      setSavingTpl(false);
    }
  };

  const effectivePage = resolveEffectivePageNumber(currentPlacement, activeDoc.pageCount);
  const pageDims = activeDoc.pages[effectivePage - 1] ?? activeDoc.pages[0] ?? { width: 595, height: 842 };
  const ptToMm = (pt: number) => Math.round((pt * 25.4) / 72);

  const handleWidthChangePct = (nextPct: number) => {
    const requestedW = Math.min(Math.max(MIN_SIG_WIDTH_NORM, nextPct / 100), MAX_SIG_WIDTH_NORM);
    let nextW = requestedW;
    let nextH = currentPlacement.heightNorm;

    if (lockAspectRatio && currentPlacement.widthNorm > 0) {
      const ratio = currentPlacement.heightNorm / currentPlacement.widthNorm;
      const candidateH = requestedW * ratio;
      if (candidateH < MIN_SIG_HEIGHT_NORM) {
        nextH = MIN_SIG_HEIGHT_NORM;
        nextW = Math.min(MAX_SIG_WIDTH_NORM, nextH / ratio);
      } else if (candidateH > MAX_SIG_HEIGHT_NORM) {
        nextH = MAX_SIG_HEIGHT_NORM;
        nextW = Math.min(MAX_SIG_WIDTH_NORM, nextH / ratio);
      } else {
        nextH = candidateH;
      }
    }

    const nextX = Math.min(currentPlacement.xNorm, Math.max(0, 1 - nextW));
    const nextY = Math.min(currentPlacement.yNorm, Math.max(0, 1 - nextH));
    updateCurrentPlacement({
      ...currentPlacement,
      xNorm: nextX,
      yNorm: nextY,
      widthNorm: nextW,
      heightNorm: nextH,
    });
  };

  const handleHeightChangePct = (nextPct: number) => {
    const requestedH = Math.min(Math.max(MIN_SIG_HEIGHT_NORM, nextPct / 100), MAX_SIG_HEIGHT_NORM);
    let nextH = requestedH;
    let nextW = currentPlacement.widthNorm;

    if (lockAspectRatio && currentPlacement.heightNorm > 0) {
      const ratio = currentPlacement.widthNorm / currentPlacement.heightNorm;
      const candidateW = requestedH * ratio;
      if (candidateW < MIN_SIG_WIDTH_NORM) {
        nextW = MIN_SIG_WIDTH_NORM;
        nextH = Math.min(MAX_SIG_HEIGHT_NORM, nextW / ratio);
      } else if (candidateW > MAX_SIG_WIDTH_NORM) {
        nextW = MAX_SIG_WIDTH_NORM;
        nextH = Math.min(MAX_SIG_HEIGHT_NORM, nextW / ratio);
      } else {
        nextW = candidateW;
      }
    }

    const nextX = Math.min(currentPlacement.xNorm, Math.max(0, 1 - nextW));
    const nextY = Math.min(currentPlacement.yNorm, Math.max(0, 1 - nextH));
    updateCurrentPlacement({
      ...currentPlacement,
      xNorm: nextX,
      yNorm: nextY,
      widthNorm: nextW,
      heightNorm: nextH,
    });
  };

  const handleResetSize = () => {
    const nextW = DEFAULT_PLACEMENT.widthNorm;
    const nextH = DEFAULT_PLACEMENT.heightNorm;
    updateCurrentPlacement({
      ...currentPlacement,
      widthNorm: nextW,
      heightNorm: nextH,
      xNorm: Math.min(currentPlacement.xNorm, Math.max(0, 1 - nextW)),
      yNorm: Math.min(currentPlacement.yNorm, Math.max(0, 1 - nextH)),
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Visualizador e Posicionamento da Assinatura
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Clique em qualquer página para posicionar a assinatura, arraste ou redimensione pelos cantos.
          </p>
        </div>

        <button
          type="button"
          disabled={!selectedCertificate || selectedCertificate.status !== 'valid'}
          onClick={onRequestSignConfirmation}
          className="min-h-11 px-5 py-2.5 bg-[#686e78] hover:bg-[#565b64] disabled:opacity-45 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shrink-0"
        >
          <FileCheck2 className="w-4 h-4" />
          <span>Confirmar e Assinar ({readyDocs.length})</span>
        </button>
      </div>

      {/* Certificate Status Banner */}
      {!selectedCertificate ? (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-amber-900">
            <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Nenhum certificado A1 selecionado</p>
              <p className="text-xs text-amber-800">
                Selecione ou importe um certificado .PFX/.P12 (Local ou Centralizado) para vincular à assinatura criptográfica.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenCertificates}
            className="min-h-10 px-4 py-2 bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer shrink-0"
          >
            Selecionar Certificado A1
          </button>
        </div>
      ) : (
        <div className="p-3.5 rounded-xl bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck className="w-5 h-5 text-[#686e78] shrink-0" />
            <div className="min-w-0">
              <span className="font-semibold text-slate-900 truncate block">
                {selectedCertificate.holderName}
              </span>
              <span className="text-slate-500">
                {selectedCertificate.cpfOrCnpj ? `${selectedCertificate.cpfOrCnpj} · ` : ''}
                {selectedCertificate.modality === 'local' ? 'Modalidade A (Local)' : 'Modalidade B (Centralizado)'}
                {' · '}AC: {selectedCertificate.issuerName}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenCertificates}
            className="text-xs font-medium text-[#686e78] hover:underline whitespace-nowrap cursor-pointer self-start sm:self-center"
          >
            Trocar certificado
          </button>
        </div>
      )}

      {/* Batch Mode & Controls + PDF Canvas */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left Controls Rail */}
        <div className="xl:col-span-4 space-y-4 bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          {/* Multi-Document Preview Selector */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Documento em visualização ({readyDocs.length} no lote)
            </label>
            <select
              value={activeDoc.id}
              onChange={(e) => onSelectDoc(e.target.value)}
              className="w-full min-h-10 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              {readyDocs.map((doc, i) => (
                <option key={doc.id} value={doc.id}>
                  {i + 1}. {doc.fileName} ({doc.pageCount} pág.)
                </option>
              ))}
            </select>
          </div>

          {/* Batch Mode 1 / 2 / 3 */}
          {readyDocs.length > 1 && (
            <div className="pt-3 border-t border-slate-100">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-2">
                <Layers className="w-3.5 h-3.5 text-[#686e78]" />
                <span>Modo de posicionamento em lote</span>
              </label>
              <div className="grid grid-cols-1 gap-1.5">
                {[
                  {
                    id: 'standardized' as const,
                    title: 'Modo 2 · Assinatura padronizada',
                    desc: 'Aplica esta mesma posição a todos os PDFs.',
                  },
                  {
                    id: 'individual' as const,
                    title: 'Modo 1 · Assinatura individual',
                    desc: 'Configura a posição separadamente por documento.',
                  },
                  {
                    id: 'template' as const,
                    title: 'Modo 3 · Assinatura por modelo',
                    desc: 'Utiliza um modelo salvo com coordenadas relativas.',
                  },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeBatchMode(opt.id)}
                    className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                      batchMode === opt.id
                        ? 'border-[#686e78] bg-[#686e78]/10'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900">{opt.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Template Selector */}
          <div className="pt-3 border-t border-slate-100">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Aplicar modelo salvo
            </label>
            <select
              value={selectedTemplateId}
              onChange={(e) => onApplyTemplate(e.target.value)}
              className="w-full min-h-10 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              <option value="">Posição personalizada</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          {/* Target Page Mode */}
          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <label className="block text-xs font-semibold text-slate-700">
              Página de aplicação
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { id: 'first' as const, label: 'Primeira' },
                { id: 'last' as const, label: 'Última' },
                { id: 'specific' as const, label: 'Específica' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() =>
                    updateCurrentPlacement({
                      ...currentPlacement,
                      pageMode: m.id,
                      pageNumber:
                        m.id === 'first'
                          ? 1
                          : m.id === 'last'
                            ? activeDoc.pageCount
                            : effectivePage,
                    })
                  }
                  className={`min-h-9 px-2 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                    currentPlacement.pageMode === m.id
                      ? 'bg-[#686e78] border-[#686e78] text-white'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {currentPlacement.pageMode === 'specific' && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-600">Número da página:</span>
                <input
                  type="number"
                  min={1}
                  max={activeDoc.pageCount}
                  value={currentPlacement.pageNumber}
                  onChange={(e) =>
                    updateCurrentPlacement({
                      ...currentPlacement,
                      pageNumber: Math.min(
                        Math.max(1, Number(e.target.value) || 1),
                        activeDoc.pageCount
                      ),
                    })
                  }
                  className="w-20 px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-center"
                />
              </div>
            )}
          </div>

          {/* Invisible vs Visual Signature */}
          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={currentPlacement.invisible}
                onChange={(e) =>
                  updateCurrentPlacement({
                    ...currentPlacement,
                    invisible: e.target.checked,
                  })
                }
                className="mt-0.5 rounded border-slate-300 text-[#686e78] accent-[#686e78]"
              />
              <div>
                <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                  Assinatura criptográfica invisível
                </span>
                <span className="text-[11px] text-slate-500 block mt-0.5">
                  Mantém a assinatura PAdES válida no PDF sem inserir quadro visual sobre o texto.
                </span>
              </div>
            </label>

            {!currentPlacement.invisible && (
              <div className="pl-6 space-y-1.5 text-xs text-slate-700">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={currentPlacement.style.showCpfCnpj}
                    onChange={(e) =>
                      updateCurrentPlacement({
                        ...currentPlacement,
                        style: { ...currentPlacement.style, showCpfCnpj: e.target.checked },
                      })
                    }
                    className="rounded border-slate-300 text-[#686e78] accent-[#686e78]"
                  />
                  <span>Exibir CPF/CNPJ do titular</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={currentPlacement.style.showDateTime}
                    onChange={(e) =>
                      updateCurrentPlacement({
                        ...currentPlacement,
                        style: { ...currentPlacement.style, showDateTime: e.target.checked },
                      })
                    }
                    className="rounded border-slate-300 text-[#686e78] accent-[#686e78]"
                  />
                  <span>Exibir data e horário</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={currentPlacement.style.showCertificateInfo}
                    onChange={(e) =>
                      updateCurrentPlacement({
                        ...currentPlacement,
                        style: {
                          ...currentPlacement.style,
                          showCertificateInfo: e.target.checked,
                        },
                      })
                    }
                    className="rounded border-slate-300 text-[#686e78] accent-[#686e78]"
                  />
                  <span>Exibir AC emissora e número de série</span>
                </label>
              </div>
            )}
          </div>

          {/* Reason & Location */}
          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Motivo (Reason)</label>
              <input
                type="text"
                value={currentPlacement.reason}
                onChange={(e) =>
                  updateCurrentPlacement({ ...currentPlacement, reason: e.target.value })
                }
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Localidade (Location)</label>
              <input
                type="text"
                value={currentPlacement.location}
                onChange={(e) =>
                  updateCurrentPlacement({ ...currentPlacement, location: e.target.value })
                }
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Size & Position Controls */}
          {!currentPlacement.invisible && (
            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">
                  Tamanho e Posição
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLockAspectRatio((v) => !v)}
                    title={
                      lockAspectRatio
                        ? 'Desbloquear proporção entre largura e altura'
                        : 'Manter proporção fixa entre largura e altura'
                    }
                    className={`min-h-8 px-2 py-1 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                      lockAspectRatio
                        ? 'bg-[#686e78]/12 border-[#686e78] text-[#494e56]'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {lockAspectRatio ? (
                      <Lock className="w-3 h-3" />
                    ) : (
                      <Unlock className="w-3 h-3" />
                    )}
                    <span>Proporção</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleResetSize}
                    title="Restaurar tamanho padrão"
                    className="min-h-8 px-2 py-1 rounded-md border border-slate-200 text-[11px] font-medium text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Padrão</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <NumericPercentInput
                  label="Largura"
                  valuePct={currentPlacement.widthNorm * 100}
                  minPct={MIN_SIG_WIDTH_NORM * 100}
                  maxPct={MAX_SIG_WIDTH_NORM * 100}
                  unitHint={`${ptToMm(currentPlacement.widthNorm * pageDims.width)} mm`}
                  onCommitPct={handleWidthChangePct}
                />
                <NumericPercentInput
                  label="Altura"
                  valuePct={currentPlacement.heightNorm * 100}
                  minPct={MIN_SIG_HEIGHT_NORM * 100}
                  maxPct={MAX_SIG_HEIGHT_NORM * 100}
                  unitHint={`${ptToMm(currentPlacement.heightNorm * pageDims.height)} mm`}
                  onCommitPct={handleHeightChangePct}
                />
                <NumericPercentInput
                  label="Posição X"
                  valuePct={currentPlacement.xNorm * 100}
                  minPct={0}
                  maxPct={Math.max(0, (1 - currentPlacement.widthNorm) * 100)}
                  onCommitPct={(pct) =>
                    updateCurrentPlacement({
                      ...currentPlacement,
                      xNorm: Math.min(Math.max(0, pct / 100), 1 - currentPlacement.widthNorm),
                    })
                  }
                />
                <NumericPercentInput
                  label="Posição Y"
                  valuePct={currentPlacement.yNorm * 100}
                  minPct={0}
                  maxPct={Math.max(0, (1 - currentPlacement.heightNorm) * 100)}
                  onCommitPct={(pct) =>
                    updateCurrentPlacement({
                      ...currentPlacement,
                      yNorm: Math.min(Math.max(0, pct / 100), 1 - currentPlacement.heightNorm),
                    })
                  }
                />
              </div>

              <p className="text-[11px] text-slate-500">
                O conteúdo da assinatura acompanha proporcionalmente o tamanho definido.
              </p>
            </div>
          )}

          {/* Relative Coordinates Readout & Save Template */}
          <div className="pt-3 border-t border-slate-100 space-y-2.5">

            {!showSaveTpl ? (
              <button
                type="button"
                onClick={() => setShowSaveTpl(true)}
                className="w-full min-h-10 px-3 py-2 border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <BookmarkPlus className="w-3.5 h-3.5 text-[#686e78]" />
                <span>Salvar posição como modelo</span>
              </button>
            ) : (
              <form onSubmit={handleSaveNewTemplate} className="space-y-2 p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                <input
                  type="text"
                  required
                  placeholder="Nome do modelo (ex.: Contrato Rodapé)"
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSaveTpl(false)}
                    className="px-2.5 py-1 text-xs text-slate-600 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingTpl}
                    className="px-3 py-1 bg-[#686e78] hover:bg-[#565b64] text-white text-xs font-semibold rounded cursor-pointer inline-flex items-center gap-1"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Salvar</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Right Interactive PDF Viewer */}
        <div className="xl:col-span-8">
          <PdfCanvasViewer
            pdfBytes={activeDoc.bytes}
            fileName={activeDoc.fileName}
            placement={currentPlacement}
            onChangePlacement={updateCurrentPlacement}
            selectedCertificate={selectedCertificate}
            lockAspectRatio={lockAspectRatio}
          />
        </div>
      </div>
    </div>
  );
};
