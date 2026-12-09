import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  ScrollText,
  ZoomIn,
  ZoomOut,
  MoveHorizontal,
} from 'lucide-react';
import type { CertificateMetadata, SignaturePlacement } from '../../types/domain';
import { SignatureOverlay } from '../signature_position/SignatureOverlay';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

interface PdfCanvasViewerProps {
  pdfBytes: Uint8Array;
  fileName: string;
  placement?: SignaturePlacement;
  onChangePlacement?: (next: SignaturePlacement) => void;
  selectedCertificate?: CertificateMetadata | null;
  readOnly?: boolean;
  lockAspectRatio?: boolean;
}

interface RenderedPageCanvasProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  isTargetPage: boolean;
  placement?: SignaturePlacement;
  onChangePlacement?: (next: SignaturePlacement) => void;
  selectedCertificate?: CertificateMetadata | null;
  readOnly?: boolean;
  lockAspectRatio?: boolean;
  onSelectPageForSignature?: (pageNum: number) => void;
}

const RenderedPageCanvas: React.FC<RenderedPageCanvasProps> = ({
  pdfDoc,
  pageNumber,
  scale,
  isTargetPage,
  placement,
  onChangePlacement,
  selectedCertificate,
  readOnly,
  lockAspectRatio,
  onSelectPageForSignature,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 595, height: 842 });

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    async function render() {
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled) return;
      const viewport = page.getViewport({ scale });
      setSize({ width: viewport.width, height: viewport.height });

      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      renderTask = page.render({
        canvasContext: ctx,
        viewport,
        canvas,
      });
      await renderTask.promise;
    }

    render().catch(() => {
      // ignore cancelled render
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNumber, scale]);

  const handlePageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (readOnly || !placement || !onChangePlacement) return;
    const target = e.target as HTMLElement;
    if (target.closest('[data-signature-box="true"]')) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = (e.clientX - rect.left) / rect.width;
    const clickY = (e.clientY - rect.top) / rect.height;

    const xNorm = Math.min(Math.max(0, clickX - placement.widthNorm / 2), 1 - placement.widthNorm);
    const yNorm = Math.min(Math.max(0, clickY - placement.heightNorm / 2), 1 - placement.heightNorm);

    onChangePlacement({
      ...placement,
      pageMode: 'specific',
      pageNumber,
      xNorm,
      yNorm,
    });
    onSelectPageForSignature?.(pageNumber);
  };

  return (
    <div className="flex flex-col items-center">
      <div className="mb-1.5 flex items-center gap-2 text-xs text-slate-500 tabular-nums">
        <span>Página {pageNumber}</span>
        {isTargetPage && placement && !placement.invisible && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-[#686e78]">Assinatura posicionada aqui</span>
          </>
        )}
      </div>
      <div
        onClick={handlePageClick}
        className={`relative bg-white border ${
          isTargetPage ? 'border-[#686e78]' : 'border-slate-300'
        } shadow-sm select-none ${!readOnly ? 'cursor-crosshair' : ''}`}
        style={{ width: size.width, height: size.height }}
      >
        <canvas ref={canvasRef} className="block" />
        {isTargetPage && placement && !placement.invisible && onChangePlacement && (
          <SignatureOverlay
            containerWidth={size.width}
            containerHeight={size.height}
            placement={placement}
            onChange={onChangePlacement}
            certificate={selectedCertificate ?? null}
            readOnly={readOnly}
            lockAspectRatio={lockAspectRatio}
          />
        )}
      </div>
    </div>
  );
};

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({
  pdfBytes,
  fileName,
  placement,
  onChangePlacement,
  selectedCertificate,
  readOnly = false,
  lockAspectRatio = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [totalPages, setTotalPages] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1.0);
  const [continuousScroll, setContinuousScroll] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;

    setLoadError(null);
    const copy = new Uint8Array(pdfBytes.length);
    copy.set(pdfBytes);

    const loadingTask = pdfjsLib.getDocument({ data: copy });
    loadingTask.promise
      .then((doc) => {
        if (!active) {
          void loadingTask.destroy();
          return;
        }
        loadedDoc = doc;
        setPdfDoc(doc);
        setTotalPages(doc.numPages);
        setCurrentPage(1);
      })
      .catch(() => {
        if (!active) return;
        setLoadError('Não foi possível renderizar o documento PDF.');
      });

    return () => {
      active = false;
      if (loadedDoc) {
        void loadingTask.destroy();
      }
    };
  }, [pdfBytes]);

  const fitToWidth = useCallback(async () => {
    if (!pdfDoc || !scrollAreaRef.current) return;
    const page = await pdfDoc.getPage(currentPage);
    const viewport = page.getViewport({ scale: 1 });
    const available = Math.max(280, scrollAreaRef.current.clientWidth - 48);
    const nextScale = Math.min(2.2, Math.max(0.45, available / viewport.width));
    setScale(Number(nextScale.toFixed(2)));
  }, [pdfDoc, currentPage]);

  useEffect(() => {
    if (pdfDoc) {
      void fitToWidth();
    }
  }, [pdfDoc, fitToWidth]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      await containerRef.current.requestFullscreen?.();
    } else {
      await document.exitFullscreen?.();
    }
  };

  const effectiveTargetPage = useMemo(() => {
    if (!placement) return 1;
    if (placement.pageMode === 'first') return 1;
    if (placement.pageMode === 'last') return totalPages;
    return Math.min(Math.max(1, placement.pageNumber), totalPages);
  }, [placement, totalPages]);

  const pageNumbersToRender = useMemo(() => {
    if (!continuousScroll) return [currentPage];
    return Array.from({ length: totalPages }, (_, idx) => idx + 1);
  }, [continuousScroll, currentPage, totalPages]);

  const goToPage = (pageNum: number) => {
    const clamped = Math.min(Math.max(1, pageNum), totalPages);
    setCurrentPage(clamped);
    if (continuousScroll && scrollAreaRef.current) {
      const el = scrollAreaRef.current.querySelector(`[data-page-wrapper="${clamped}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div
      ref={containerRef}
      className={`flex flex-col border border-slate-200 rounded-xl bg-slate-100 overflow-hidden ${
        isFullscreen ? 'h-screen w-screen rounded-none' : 'h-[640px] sm:h-[720px]'
      }`}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-white border-b border-slate-200">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => goToPage(currentPage - 1)}
            disabled={currentPage <= 1}
            aria-label="Página anterior"
            className="min-h-10 min-w-10 px-2 flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1.5 px-2 text-xs text-slate-700 tabular-nums whitespace-nowrap">
            <span>Página</span>
            <input
              type="number"
              min={1}
              max={totalPages}
              value={currentPage}
              onChange={(e) => goToPage(Number(e.target.value) || 1)}
              className="w-12 px-1.5 py-1 text-center border border-slate-300 rounded text-xs font-mono"
            />
            <span className="text-slate-500">de {totalPages}</span>
          </div>

          <button
            type="button"
            onClick={() => goToPage(currentPage + 1)}
            disabled={currentPage >= totalPages}
            aria-label="Próxima página"
            className="min-h-10 min-w-10 px-2 flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="hidden lg:block text-xs text-slate-500 truncate max-w-xs" title={fileName}>
          {fileName}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.4, Number((s - 0.15).toFixed(2))))}
            aria-label="Reduzir zoom"
            className="min-h-10 min-w-10 px-2 flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-xs font-mono text-slate-700 w-12 text-center tabular-nums">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.5, Number((s + 0.15).toFixed(2))))}
            aria-label="Aumentar zoom"
            className="min-h-10 min-w-10 px-2 flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => void fitToWidth()}
            title="Ajustar à largura"
            className="min-h-10 px-2.5 flex items-center gap-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            <MoveHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Ajustar</span>
          </button>

          <button
            type="button"
            onClick={() => setContinuousScroll((v) => !v)}
            title="Alternar rolagem contínua"
            className={`min-h-10 px-2.5 flex items-center gap-1.5 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer ${
              continuousScroll
                ? 'bg-[#686e78]/12 border-[#686e78] text-[#494e56]'
                : 'border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <ScrollText className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Contínuo</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
            className="min-h-10 min-w-10 px-2 flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Scrollable Page Viewport */}
      <div
        ref={scrollAreaRef}
        className="flex-1 overflow-auto p-4 sm:p-6 space-y-6"
      >
        {loadError && (
          <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
            {loadError}
          </div>
        )}

        {!pdfDoc && !loadError && (
          <div className="py-20 text-center text-sm text-slate-500">
            Renderizando páginas do PDF...
          </div>
        )}

        {pdfDoc &&
          pageNumbersToRender.map((pageNum) => (
            <div key={pageNum} data-page-wrapper={pageNum}>
              <RenderedPageCanvas
                pdfDoc={pdfDoc}
                pageNumber={pageNum}
                scale={scale}
                isTargetPage={pageNum === effectiveTargetPage}
                placement={placement}
                onChangePlacement={onChangePlacement}
                selectedCertificate={selectedCertificate}
                readOnly={readOnly}
                lockAspectRatio={lockAspectRatio}
                onSelectPageForSignature={(num) => setCurrentPage(num)}
              />
            </div>
          ))}
      </div>
    </div>
  );
};
