import React, { useState } from 'react';
import { ShieldCheck, Lock, X, AlertCircle } from 'lucide-react';
import type {
  BatchPositionMode,
  CertificateMetadata,
  ImportedDocument,
  UserAccount,
} from '../../types/domain';

interface ConfirmOperationModalProps {
  open: boolean;
  onClose: () => void;
  currentUser: UserAccount;
  certificate: CertificateMetadata;
  documents: ImportedDocument[];
  batchMode: BatchPositionMode;
  requireReauthForCentralized: boolean;
  onConfirm: (authInput: { devicePin?: string; operatorPassword?: string }) => Promise<void>;
}

export const ConfirmOperationModal: React.FC<ConfirmOperationModalProps> = ({
  open,
  onClose,
  currentUser,
  certificate,
  documents,
  batchMode,
  requireReauthForCentralized,
  onConfirm,
}) => {
  const [explicitConsent, setExplicitConsent] = useState(false);
  const [secretInput, setSecretInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const readyDocs = documents.filter((d) => d.status === 'ready');
  const isLocal = certificate.modality === 'local';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!explicitConsent) {
      setError('Confirme a autorização expressa para executar a assinatura digital.');
      return;
    }

    if (isLocal && !secretInput) {
      setError('Informe o PIN do cofre local deste dispositivo.');
      return;
    }
    if (!isLocal && requireReauthForCentralized && !secretInput) {
      setError('Confirme sua senha de operador para autorizar o uso do certificado centralizado.');
      return;
    }

    setSubmitting(true);
    try {
      await onConfirm(
        isLocal ? { devicePin: secretInput } : { operatorPassword: secretInput }
      );
      setSecretInput('');
      setExplicitConsent(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na autorização da assinatura.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl overflow-hidden shadow-lg">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#686e78]" />
            <h3 className="text-base font-semibold text-slate-900">
              Confirmação e Autorização da Assinatura
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3.5">
            <div>
              <span className="text-slate-500 block">Operador solicitante</span>
              <span className="font-semibold text-slate-900">{currentUser.name}</span>
              <span className="block text-slate-500">{currentUser.email}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Titular do certificado A1</span>
              <span className="font-semibold text-slate-900">{certificate.holderName}</span>
              <span className="block text-slate-500">
                {certificate.cpfOrCnpj || 'Certificado A1'} ·{' '}
                {isLocal ? 'Modalidade A (Local)' : 'Modalidade B (Centralizado)'}
              </span>
            </div>
          </div>

          <div className="text-xs text-slate-600 space-y-1">
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span>Documentos no lote</span>
              <strong className="text-slate-900 tabular-nums">{readyDocs.length} PDF(s)</strong>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span>Modo de posicionamento</span>
              <strong className="text-slate-900">
                {batchMode === 'individual'
                  ? 'Individual por documento'
                  : batchMode === 'template'
                    ? 'Por modelo salvo'
                    : 'Padronizado'}
              </strong>
            </div>
            <div className="flex justify-between py-1">
              <span>Padrão criptográfico</span>
              <strong className="text-slate-900">PAdES PKCS#7 (SHA-256)</strong>
            </div>
          </div>

          {(isLocal || requireReauthForCentralized) && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {isLocal
                  ? 'PIN do cofre local no dispositivo'
                  : 'Senha da conta do operador (autorização expressa)'}
              </label>
              <div className="relative">
                <input
                  type="password"
                  required
                  value={secretInput}
                  onChange={(e) => setSecretInput(e.target.value)}
                  placeholder={isLocal ? 'Digite o PIN definido na importação' : 'Digite sua senha de login'}
                  className="w-full min-h-11 px-3.5 py-2 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#686e78]"
                />
                <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 top-3.5 pointer-events-none" />
              </div>
            </div>
          )}

          <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#686e78]/10 border border-[#686e78]/30 text-xs text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={explicitConsent}
              onChange={(e) => setExplicitConsent(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-[#686e78] accent-[#686e78]"
            />
            <span>
              Autorizo expressamente a aposição de assinatura digital criptográfica PAdES nos {readyDocs.length} documento(s) listado(s) utilizando a chave privada A1 de{' '}
              <strong>{certificate.holderName}</strong>, ciente de que a operação será registrada em auditoria com os hashes SHA-256.
            </span>
          </label>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-10 px-4 py-2 border border-slate-300 text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-10 px-5 py-2 bg-[#686e78] hover:bg-[#565b64] disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              {submitting ? 'Iniciando processamento...' : 'Assinar Documentos Agora'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
