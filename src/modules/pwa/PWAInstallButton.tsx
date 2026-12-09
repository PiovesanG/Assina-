import { useState } from 'react';
import { Download, PlusSquare, Share, X } from 'lucide-react';
import { usePWAInstall } from './usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'full';
}

export function PWAInstallButton({ variant = 'compact' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;
  if (!isInstallable && !isIOS) return null;

  const buttonClasses =
    variant === 'full'
      ? 'w-full min-h-10 px-3 py-2 bg-[#686e78] hover:bg-[#565b64] text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer'
      : 'min-h-10 px-3 py-2 border border-[#686e78] text-[#494e56] hover:bg-[#686e78]/10 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer';

  if (isInstallable) {
    return (
      <button type="button" onClick={() => void promptInstall()} className={buttonClasses}>
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Instalar App</span>
      </button>
    );
  }

  return (
    <>
      <button type="button" onClick={() => setShowIOSGuide(true)} className={buttonClasses}>
        <Share className="w-3.5 h-3.5 shrink-0" />
        <span>Instalar no iOS</span>
      </button>

      {showIOSGuide && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 max-w-sm w-full space-y-4 text-left">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Instalar Assinaê no iPhone / iPad
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Use o aplicativo em tela cheia direto da tela inicial.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="Fechar instruções"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ol className="space-y-3 text-xs text-slate-700">
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded bg-slate-100 text-slate-800 font-semibold flex items-center justify-center shrink-0">
                  1
                </span>
                <span>
                  Toque no botão <strong>Compartilhar</strong>{' '}
                  <Share className="w-3.5 h-3.5 inline text-[#686e78]" /> na barra do Safari.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded bg-slate-100 text-slate-800 font-semibold flex items-center justify-center shrink-0">
                  2
                </span>
                <span>
                  Role e selecione <strong>Adicionar à Tela de Início</strong>{' '}
                  <PlusSquare className="w-3.5 h-3.5 inline text-[#686e78]" />.
                </span>
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full min-h-10 bg-[#686e78] hover:bg-[#565b64] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
            >
              Entendi
            </button>
          </div>
        </div>
      )}
    </>
  );
}
