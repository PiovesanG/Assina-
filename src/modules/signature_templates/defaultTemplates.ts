import type { SignaturePlacement, SignatureTemplate } from '../../types/domain';

export const DEFAULT_STYLE = {
  showCpfCnpj: true,
  showDateTime: true,
  showCertificateInfo: true,
  borderColorHex: '#686e78',
  accentColorHex: '#686e78',
};

export const DEFAULT_PLACEMENT: SignaturePlacement = {
  pageMode: 'last',
  pageNumber: 1,
  xNorm: 0.54,
  yNorm: 0.78,
  widthNorm: 0.38,
  heightNorm: 0.11,
  invisible: false,
  reason: 'Assinatura Digital ICP-Brasil A1',
  location: 'Brasil',
  style: DEFAULT_STYLE,
};

export const BUILTIN_TEMPLATES: SignatureTemplate[] = [
  {
    id: 'tpl-last-bottom-right',
    name: 'Modelo 1: Última página · Inferior direito',
    description: 'Padrão corporativo para contratos e termos na última página, canto inferior direito.',
    isDefault: true,
    placement: {
      pageMode: 'last',
      pageNumber: 1,
      xNorm: 0.54,
      yNorm: 0.78,
      widthNorm: 0.38,
      heightNorm: 0.11,
      invisible: false,
      reason: 'Assinatura Digital ICP-Brasil A1',
      location: 'Brasil',
      style: DEFAULT_STYLE,
    },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl-last-bottom-left',
    name: 'Modelo 2: Última página · Inferior esquerdo',
    description: 'Ideal para segunda assinatura ou rubrica em paralelo no rodapé esquerdo.',
    placement: {
      pageMode: 'last',
      pageNumber: 1,
      xNorm: 0.08,
      yNorm: 0.78,
      widthNorm: 0.38,
      heightNorm: 0.11,
      invisible: false,
      reason: 'Assinatura Digital ICP-Brasil A1',
      location: 'Brasil',
      style: DEFAULT_STYLE,
    },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl-first-bottom-center',
    name: 'Modelo 3: Primeira página · Centro inferior',
    description: 'Posição centralizada na parte inferior da primeira página (ofícios e declarações).',
    placement: {
      pageMode: 'first',
      pageNumber: 1,
      xNorm: 0.31,
      yNorm: 0.80,
      widthNorm: 0.38,
      heightNorm: 0.11,
      invisible: false,
      reason: 'Assinatura Digital ICP-Brasil A1',
      location: 'Brasil',
      style: DEFAULT_STYLE,
    },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl-invisible-pades',
    name: 'Modelo 4: Assinatura criptográfica invisível',
    description: 'Preserva o layout visual intacto mantendo a assinatura PAdES criptográfica completa.',
    placement: {
      pageMode: 'last',
      pageNumber: 1,
      xNorm: 0.54,
      yNorm: 0.78,
      widthNorm: 0.38,
      heightNorm: 0.11,
      invisible: true,
      reason: 'Assinatura Digital Invisível ICP-Brasil A1',
      location: 'Brasil',
      style: DEFAULT_STYLE,
    },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

export function resolveEffectivePageNumber(placement: SignaturePlacement, totalPages: number): number {
  if (totalPages <= 1) return 1;
  if (placement.pageMode === 'first') return 1;
  if (placement.pageMode === 'last') return totalPages;
  return Math.min(Math.max(1, placement.pageNumber), totalPages);
}
