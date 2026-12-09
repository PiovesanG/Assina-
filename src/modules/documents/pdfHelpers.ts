import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { ImportedDocument, PdfPageDimensions } from '../../types/domain';
import { computeSha256HexSync } from '../signature_engine/padesSigner';

const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB per PDF

export async function inspectImportedPdfFile(file: File): Promise<ImportedDocument> {
  const id = crypto.randomUUID();
  const importedAt = new Date().toISOString();

  if (file.size === 0) {
    return {
      id,
      fileName: file.name,
      fileSize: 0,
      sha256Original: '',
      pageCount: 0,
      pages: [],
      status: 'invalid',
      errorMessage: 'Arquivo vazio (0 bytes).',
      importedAt,
    };
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      id,
      fileName: file.name,
      fileSize: file.size,
      sha256Original: '',
      pageCount: 0,
      pages: [],
      status: 'invalid',
      errorMessage: 'Arquivo excede o limite máximo de 50 MB por documento.',
      importedAt,
    };
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  // Verify %PDF- header signature
  const header = String.fromCharCode(...bytes.subarray(0, 5));
  if (header !== '%PDF-') {
    return {
      id,
      fileName: file.name,
      fileSize: file.size,
      sha256Original: computeSha256HexSync(bytes),
      pageCount: 0,
      pages: [],
      status: 'invalid',
      errorMessage: 'Arquivo não corresponde a um documento PDF válido.',
      importedAt,
    };
  }

  const sha256Original = computeSha256HexSync(bytes);

  try {
    const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: false });
    const rawPages = pdfDoc.getPages();
    const pages: PdfPageDimensions[] = rawPages.map((p, idx) => {
      const size = p.getSize();
      return {
        pageNumber: idx + 1,
        width: size.width,
        height: size.height,
      };
    });

    if (pages.length === 0) {
      return {
        id,
        fileName: file.name,
        fileSize: file.size,
        sha256Original,
        pageCount: 0,
        pages: [],
        status: 'invalid',
        errorMessage: 'O documento PDF não contém páginas.',
        importedAt,
      };
    }

    return {
      id,
      fileName: file.name,
      fileSize: file.size,
      sha256Original,
      pageCount: pages.length,
      pages,
      status: 'ready',
      bytes,
      importedAt,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('encrypt') || msg.includes('password')) {
      return {
        id,
        fileName: file.name,
        fileSize: file.size,
        sha256Original,
        pageCount: 0,
        pages: [],
        status: 'encrypted',
        errorMessage: 'PDF protegido por senha ou criptografia de abertura.',
        importedAt,
      };
    }
    return {
      id,
      fileName: file.name,
      fileSize: file.size,
      sha256Original,
      pageCount: 0,
      pages: [],
      status: 'invalid',
      errorMessage: 'Estrutura PDF corrompida ou incompatível.',
      importedAt,
    };
  }
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function buildSignedFileName(originalName: string): string {
  const base = originalName.replace(/\.pdf$/i, '');
  return `${base}_assinado.pdf`;
}

/**
 * Creates a clean multi-page sample PDF document in memory for quick workflow verification.
 */
export async function generateSampleContractPdf(title = 'Contrato de Prestação de Serviços Digitais'): Promise<File> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const page1 = doc.addPage([595.28, 841.89]); // A4
  page1.drawRectangle({ x: 48, y: 760, width: 499, height: 36, color: rgb(0.94, 0.96, 1) });
  page1.drawText(title.toUpperCase(), {
    x: 58,
    y: 774,
    size: 12,
    font: bold,
    color: rgb(0.08, 0.22, 0.56),
  });

  const paragraphs1 = [
    'CLÁUSULA PRIMEIRA - DO OBJETO',
    'O presente instrumento estabelece os termos para formalização eletrônica de documentos',
    'em formato PDF com assinatura digital criptográfica no padrão PAdES ICP-Brasil A1.',
    '',
    'CLÁUSULA SEGUNDA - DA INTEGRIDADE E AUTENTICIDADE',
    'As partes reconhecem a validade jurídica das assinaturas digitais apostas mediante',
    'certificado digital A1 (.PFX/.P12), com verificação criptográfica de integridade',
    'via resumo SHA-256 e conformidade para leitura em Adobe Acrobat Reader e VALIDAR ITI.',
    '',
    'CLÁUSULA TERCEIRA - DO FORO E DISPOSIÇÕES FINAIS',
    'Este documento possui duas páginas para demonstrar a navegação, o zoom contínuo',
    'e o posicionamento de assinatura na página desejada ou em modelos pré-definidos.',
  ];

  let y = 710;
  for (const line of paragraphs1) {
    const isHeading = line.startsWith('CLÁUSULA');
    page1.drawText(line, {
      x: 52,
      y,
      size: isHeading ? 10.5 : 10,
      font: isHeading ? bold : font,
      color: isHeading ? rgb(0.06, 0.09, 0.16) : rgb(0.22, 0.27, 0.35),
    });
    y -= line === '' ? 14 : 18;
  }

  const page2 = doc.addPage([595.28, 841.89]); // A4
  page2.drawText('ANEXO ÚNICO - TERMO DE ACEITE E ASSINATURA ELETRÔNICA', {
    x: 52,
    y: 770,
    size: 11.5,
    font: bold,
    color: rgb(0.08, 0.22, 0.56),
  });
  page2.drawText(
    'Posicione a representação visual da assinatura digital abaixo ou utilize assinatura invisível.',
    { x: 52, y: 740, size: 10, font, color: rgb(0.25, 0.3, 0.38) }
  );
  page2.drawRectangle({
    x: 52,
    y: 120,
    width: 491,
    height: 110,
    borderColor: rgb(0.82, 0.85, 0.9),
    borderWidth: 1,
    color: rgb(0.98, 0.99, 1),
  });
  page2.drawText('Área sugerida para aposição de assinatura digital PAdES', {
    x: 64,
    y: 205,
    size: 9,
    font,
    color: rgb(0.45, 0.5, 0.58),
  });

  const bytes = await doc.save();
  const safeBytes = new Uint8Array(bytes.length);
  safeBytes.set(bytes);
  return new File([safeBytes], 'contrato_exemplo_icp_brasil.pdf', { type: 'application/pdf' });
}
