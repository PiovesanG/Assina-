import type { SignatureVisualStyle } from '../../types/domain';

export const MIN_SIG_WIDTH_NORM = 0.08;
export const MIN_SIG_HEIGHT_NORM = 0.035;
export const MAX_SIG_WIDTH_NORM = 1.0;
export const MAX_SIG_HEIGHT_NORM = 1.0;

export interface SignatureTypographyMetrics {
  accentBarWidth: number;
  padLeft: number;
  padRight: number;
  padY: number;
  borderWidth: number;
  borderRadius: number;
  titleSize: number;
  bodySize: number;
  smallSize: number;
  xsSize: number;
  lineHeightMultiplier: number;
  availW: number;
  availH: number;
  totalBlockHeight: number;
}

/**
 * Computes proportional typography and spacing metrics for a signature box
 * of dimensions (width, height), ensuring the visual preview and generated
 * PDF appearance stream scale identically and never clip or lose proportion.
 */
export function computeSignatureTypography(
  width: number,
  height: number,
  style: Pick<SignatureVisualStyle, 'showCpfCnpj' | 'showDateTime' | 'showCertificateInfo'>,
  hasCpfCnpjLine: boolean
): SignatureTypographyMetrics {
  const safeW = Math.max(24, width);
  const safeH = Math.max(14, height);

  const accentBarWidth = Math.max(1.5, Math.min(24, safeW * 0.02));
  const padLeft = accentBarWidth + Math.max(3, safeW * 0.028);
  const padRight = Math.max(3, safeW * 0.03);
  const padY = Math.max(2, safeH * 0.08);

  const borderWidth = Math.max(0.75, Math.min(6, Math.min(safeW, safeH) * 0.015));
  const borderRadius = Math.max(2, Math.min(18, Math.min(safeW, safeH) * 0.045));

  const availW = Math.max(12, safeW - padLeft - padRight);
  const availH = Math.max(8, safeH - padY * 2);

  const lineWeights: number[] = [1.0, 0.92];
  if (hasCpfCnpjLine && style.showCpfCnpj) lineWeights.push(0.78);
  if (style.showDateTime) lineWeights.push(0.78);
  if (style.showCertificateInfo) lineWeights.push(0.70);

  const lineHeightMultiplier = 1.28;
  const totalWeight = lineWeights.reduce((acc, w) => acc + w, 0);

  const maxTitleByHeight = availH / (totalWeight * lineHeightMultiplier);
  // 'DOCUMENTO ASSINADO DIGITALMENTE' is 30 bold uppercase chars (~0.72 factor fits UI sans & PDF Helvetica Bold)
  const maxTitleByWidth = availW / 21.6;

  const titleSize = Math.max(2.5, Math.min(maxTitleByHeight, maxTitleByWidth));
  const bodySize = titleSize * 0.92;
  const smallSize = titleSize * 0.78;
  const xsSize = titleSize * 0.70;

  const totalBlockHeight = totalWeight * titleSize * lineHeightMultiplier;

  return {
    accentBarWidth,
    padLeft,
    padRight,
    padY,
    borderWidth,
    borderRadius,
    titleSize,
    bodySize,
    smallSize,
    xsSize,
    lineHeightMultiplier,
    availW,
    availH,
    totalBlockHeight,
  };
}
