import React, { useMemo, useRef, useState } from 'react';
import { Move } from 'lucide-react';
import type { CertificateMetadata, SignaturePlacement } from '../../types/domain';
import {
  computeSignatureTypography,
  MAX_SIG_HEIGHT_NORM,
  MAX_SIG_WIDTH_NORM,
  MIN_SIG_HEIGHT_NORM,
  MIN_SIG_WIDTH_NORM,
} from './signatureLayout';

type DragMode = 'move' | 'resize-se' | 'resize-e' | 'resize-s';

interface SignatureOverlayProps {
  containerWidth: number;
  containerHeight: number;
  placement: SignaturePlacement;
  onChange: (next: SignaturePlacement) => void;
  certificate: CertificateMetadata | null;
  readOnly?: boolean;
  lockAspectRatio?: boolean;
}

export const SignatureOverlay: React.FC<SignatureOverlayProps> = ({
  containerWidth,
  containerHeight,
  placement,
  onChange,
  certificate,
  readOnly = false,
  lockAspectRatio = false,
}) => {
  const dragModeRef = useRef<DragMode | null>(null);
  const startRef = useRef<{
    clientX: number;
    clientY: number;
    xNorm: number;
    yNorm: number;
    widthNorm: number;
    heightNorm: number;
  } | null>(null);
  const [activeMode, setActiveMode] = useState<DragMode | null>(null);

  const leftPx = placement.xNorm * containerWidth;
  const topPx = placement.yNorm * containerHeight;
  const widthPx = placement.widthNorm * containerWidth;
  const heightPx = placement.heightNorm * containerHeight;

  const metrics = useMemo(
    () =>
      computeSignatureTypography(
        widthPx,
        heightPx,
        placement.style,
        placement.style.showCpfCnpj
      ),
    [widthPx, heightPx, placement.style]
  );

  const beginInteraction = (mode: DragMode, e: React.PointerEvent) => {
    if (readOnly) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragModeRef.current = mode;
    startRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      xNorm: placement.xNorm,
      yNorm: placement.yNorm,
      widthNorm: placement.widthNorm,
      heightNorm: placement.heightNorm,
    };
    setActiveMode(mode);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const mode = dragModeRef.current;
    const start = startRef.current;
    if (!mode || !start || readOnly) return;
    e.stopPropagation();

    const safeContainerW = Math.max(containerWidth, 1);
    const safeContainerH = Math.max(containerHeight, 1);
    const dxNorm = (e.clientX - start.clientX) / safeContainerW;
    const dyNorm = (e.clientY - start.clientY) / safeContainerH;

    if (mode === 'move') {
      const nextX = Math.min(Math.max(0, start.xNorm + dxNorm), 1 - placement.widthNorm);
      const nextY = Math.min(Math.max(0, start.yNorm + dyNorm), 1 - placement.heightNorm);
      onChange({ ...placement, xNorm: nextX, yNorm: nextY });
      return;
    }

    const maxW = Math.min(MAX_SIG_WIDTH_NORM, 1 - start.xNorm);
    const maxH = Math.min(MAX_SIG_HEIGHT_NORM, 1 - start.yNorm);
    const preserveRatio = lockAspectRatio || e.shiftKey;

    if (preserveRatio && start.widthNorm > 0 && start.heightNorm > 0) {
      let scale = 1;
      if (mode === 'resize-e') {
        scale = (start.widthNorm + dxNorm) / start.widthNorm;
      } else if (mode === 'resize-s') {
        scale = (start.heightNorm + dyNorm) / start.heightNorm;
      } else {
        const scaleX = (start.widthNorm + dxNorm) / start.widthNorm;
        const scaleY = (start.heightNorm + dyNorm) / start.heightNorm;
        scale = Math.abs(dxNorm) >= Math.abs(dyNorm) ? scaleX : scaleY;
      }

      const minScale = Math.max(
        MIN_SIG_WIDTH_NORM / start.widthNorm,
        MIN_SIG_HEIGHT_NORM / start.heightNorm
      );
      const maxScale = Math.min(maxW / start.widthNorm, maxH / start.heightNorm);
      const clampedScale = Math.min(Math.max(scale, minScale), Math.max(minScale, maxScale));

      onChange({
        ...placement,
        widthNorm: start.widthNorm * clampedScale,
        heightNorm: start.heightNorm * clampedScale,
      });
      return;
    }

    let nextW = start.widthNorm;
    let nextH = start.heightNorm;

    if (mode === 'resize-e' || mode === 'resize-se') {
      nextW = Math.min(Math.max(MIN_SIG_WIDTH_NORM, start.widthNorm + dxNorm), maxW);
    }
    if (mode === 'resize-s' || mode === 'resize-se') {
      nextH = Math.min(Math.max(MIN_SIG_HEIGHT_NORM, start.heightNorm + dyNorm), maxH);
    }

    onChange({ ...placement, widthNorm: nextW, heightNorm: nextH });
  };

  const endInteraction = (e: React.PointerEvent) => {
    if (!dragModeRef.current) return;
    e.stopPropagation();
    dragModeRef.current = null;
    startRef.current = null;
    setActiveMode(null);
  };

  const nowLabel = new Date().toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const isDragging = activeMode !== null;
  const isResizing = activeMode !== null && activeMode !== 'move';

  return (
    <div
      data-signature-box="true"
      onPointerDown={(e) => beginInteraction('move', e)}
      onPointerMove={handlePointerMove}
      onPointerUp={endInteraction}
      onPointerCancel={endInteraction}
      style={{
        left: `${leftPx}px`,
        top: `${topPx}px`,
        width: `${widthPx}px`,
        height: `${heightPx}px`,
        borderColor: placement.style.borderColorHex,
        borderWidth: `${metrics.borderWidth}px`,
        borderRadius: `${metrics.borderRadius}px`,
        paddingLeft: `${metrics.padLeft}px`,
        paddingRight: `${metrics.padRight}px`,
        touchAction: 'none',
      }}
      className={`absolute bg-white/95 border-solid shadow-sm flex flex-col justify-center select-none overflow-visible ${
        readOnly ? 'cursor-default' : isDragging ? 'cursor-grabbing ring-2 ring-[#686e78]/40' : 'cursor-grab'
      }`}
    >
      {/* Live Dimension Feedback Pill During Drag/Resize */}
      {!readOnly && isResizing && (
        <div className="absolute -top-6 left-0 px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-mono tabular-nums whitespace-nowrap pointer-events-none shadow-sm">
          {(placement.widthNorm * 100).toFixed(1)}% × {(placement.heightNorm * 100).toFixed(1)}%
        </div>
      )}

      {/* Left Accent Stripe */}
      <div
        className="absolute inset-y-0 left-0 pointer-events-none"
        style={{
          width: `${metrics.accentBarWidth}px`,
          backgroundColor: placement.style.accentColorHex,
          borderTopLeftRadius: `${Math.max(0, metrics.borderRadius - metrics.borderWidth)}px`,
          borderBottomLeftRadius: `${Math.max(0, metrics.borderRadius - metrics.borderWidth)}px`,
        }}
      />

      {/* Proportionally Scaled Content */}
      <div className="min-w-0 w-full overflow-hidden">
        <div
          className="font-bold tracking-tight truncate"
          style={{
            color: '#686e78',
            fontSize: `${metrics.titleSize}px`,
            lineHeight: metrics.lineHeightMultiplier,
          }}
        >
          DOCUMENTO ASSINADO DIGITALMENTE
        </div>
        <div
          className="font-semibold text-slate-900 truncate"
          style={{
            fontSize: `${metrics.bodySize}px`,
            lineHeight: metrics.lineHeightMultiplier,
          }}
        >
          {certificate ? certificate.holderName : 'Selecione o certificado A1'}
        </div>
        {placement.style.showCpfCnpj && (
          <div
            className="text-slate-700 truncate tabular-nums"
            style={{
              fontSize: `${metrics.smallSize}px`,
              lineHeight: metrics.lineHeightMultiplier,
            }}
          >
            CPF/CNPJ: {certificate?.cpfOrCnpj || 'Será obtido do certificado A1'}
          </div>
        )}
        {placement.style.showDateTime && (
          <div
            className="text-slate-600 truncate tabular-nums"
            style={{
              fontSize: `${metrics.smallSize}px`,
              lineHeight: metrics.lineHeightMultiplier,
            }}
          >
            Data/Hora: {nowLabel}
          </div>
        )}
        {placement.style.showCertificateInfo && certificate && (
          <div
            className="text-slate-500 truncate font-mono"
            style={{
              fontSize: `${metrics.xsSize}px`,
              lineHeight: metrics.lineHeightMultiplier,
            }}
          >
            AC: {certificate.issuerName} · SN: {certificate.serialNumber.slice(0, 10)}
          </div>
        )}
      </div>

      {!readOnly && (
        <>
          <div className="absolute top-1 right-1 text-slate-400 pointer-events-none">
            <Move className="w-3 h-3" />
          </div>

          {/* Right-edge Width Resize Handle */}
          <div
            data-signature-box="true"
            onPointerDown={(e) => beginInteraction('resize-e', e)}
            onPointerMove={handlePointerMove}
            onPointerUp={endInteraction}
            onPointerCancel={endInteraction}
            title="Arraste para ajustar a largura"
            className="absolute top-2 bottom-4 -right-1.5 w-3 flex items-center justify-center cursor-ew-resize group"
          >
            <div className="w-1 h-5 rounded-full bg-[#686e78]/60 group-hover:bg-[#686e78] transition-colors" />
          </div>

          {/* Bottom-edge Height Resize Handle */}
          <div
            data-signature-box="true"
            onPointerDown={(e) => beginInteraction('resize-s', e)}
            onPointerMove={handlePointerMove}
            onPointerUp={endInteraction}
            onPointerCancel={endInteraction}
            title="Arraste para ajustar a altura"
            className="absolute left-2 right-4 -bottom-1.5 h-3 flex items-center justify-center cursor-ns-resize group"
          >
            <div className="h-1 w-5 rounded-full bg-[#686e78]/60 group-hover:bg-[#686e78] transition-colors" />
          </div>

          {/* Bottom-right Corner Resize Handle */}
          <div
            data-signature-box="true"
            onPointerDown={(e) => beginInteraction('resize-se', e)}
            onPointerMove={handlePointerMove}
            onPointerUp={endInteraction}
            onPointerCancel={endInteraction}
            title="Arraste para redimensionar largura e altura (Shift mantém proporção)"
            className="absolute -bottom-1 -right-1 w-5 h-5 flex items-end justify-end p-1 cursor-nwse-resize"
          >
            <div className="w-2.5 h-2.5 border-r-2 border-b-2 border-[#686e78]" />
          </div>
        </>
      )}
    </div>
  );
};
