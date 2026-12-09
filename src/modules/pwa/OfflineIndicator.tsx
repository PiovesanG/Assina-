import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from './useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs font-medium text-amber-900 flex items-center justify-center gap-2"
    >
      <WifiOff className="w-3.5 h-3.5 text-amber-700 shrink-0" />
      <span>
        Modo offline ativo — Certificados locais (Modalidade A) e importação de PDFs continuam funcionando no dispositivo.
      </span>
    </div>
  );
}
