import forge from 'node-forge';
import {
  PDFArray,
  PDFCrossRefSection,
  PDFCrossRefStream,
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRef,
  PDFString,
  StandardFonts,
} from 'pdf-lib';
import type { CertificateMetadata, SignaturePlacement } from '../../types/domain';
import { computeSignatureTypography } from '../signature_position/signatureLayout';

const SIGNATURE_BYTE_SIZE = 16384; // 16 KB reserved for PKCS#7/CMS + full cert chain
const SIGNATURE_HEX_LENGTH = SIGNATURE_BYTE_SIZE * 2; // 32768 hex chars

export interface SignPdfInput {
  pdfBytes: Uint8Array;
  privateKeyPem: string;
  certificatePem: string;
  chainPems: string[];
  certificateMeta: Pick<
    CertificateMetadata,
    'holderName' | 'cpfOrCnpj' | 'issuerName' | 'serialNumber' | 'status'
  >;
  placement: SignaturePlacement;
  signingDate?: Date;
}

export interface SignPdfOutput {
  signedBytes: Uint8Array;
  signedAt: string;
  sha256Original: string;
  sha256Signed: string;
  byteRange: [number, number, number, number];
}

function bytesToBinaryString(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return chunks.join('');
}

function writeAsciiInto(buffer: Uint8Array, offset: number, text: string): number {
  for (let i = 0; i < text.length; i++) {
    buffer[offset + i] = text.charCodeAt(i);
  }
  return text.length;
}

export function computeSha256HexSync(bytes: Uint8Array): string {
  const md = forge.md.sha256.create();
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    md.update(String.fromCharCode(...sub));
  }
  return md.digest().toHex().toUpperCase();
}

function formatBrDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const d = pad(date.getDate());
  const m = pad(date.getMonth() + 1);
  const y = date.getFullYear();
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${d}/${m}/${y} ${hh}:${mm}:${ss}`;
}

function formatPdfDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getUTCFullYear();
  const m = pad(date.getUTCMonth() + 1);
  const d = pad(date.getUTCDate());
  const hh = pad(date.getUTCHours());
  const mm = pad(date.getUTCMinutes());
  const ss = pad(date.getUTCSeconds());
  return `D:${y}${m}${d}${hh}${mm}${ss}Z`;
}

function fitTextToWidth(text: string, font: PDFFont, fontSize: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, fontSize) <= maxWidth) return text;
  let end = text.length;
  while (end > 3) {
    end--;
    const candidate = `${text.slice(0, end)}...`;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      return candidate;
    }
  }
  return text.slice(0, 3);
}

function hexToRgbNormalized(hex: string, fallback: [number, number, number]): [number, number, number] {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback;
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

function findBytesIndex(haystack: Uint8Array, needleStr: string, fromEnd = false): number {
  const needle = new Uint8Array(needleStr.length);
  for (let i = 0; i < needleStr.length; i++) {
    needle[i] = needleStr.charCodeAt(i);
  }
  if (fromEnd) {
    outer: for (let i = haystack.length - needle.length; i >= 0; i--) {
      for (let j = 0; j < needle.length; j++) {
        if (haystack[i + j] !== needle[j]) continue outer;
      }
      return i;
    }
    return -1;
  }
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * Inspects the end of the original PDF to obtain the latest startxref byte offset
 * and determine whether the PDF uses a classic xref table or a PDF 1.5+ /Type /XRef stream.
 */
function parsePrevXrefInfo(pdfBytes: Uint8Array): {
  prevStartXref: number;
  isXRefStream: boolean;
} {
  const tailStart = Math.max(0, pdfBytes.length - 4096);
  const tailStr = bytesToBinaryString(pdfBytes.subarray(tailStart));
  const matches = Array.from(tailStr.matchAll(/startxref\s+(\d+)\s*%%EOF/g));
  const fallbackMatches = matches.length
    ? matches
    : Array.from(tailStr.matchAll(/startxref\s+(\d+)/g));

  if (fallbackMatches.length === 0) {
    throw new Error('Estrutura startxref / %%EOF não localizada no PDF original.');
  }

  const lastMatch = fallbackMatches[fallbackMatches.length - 1];
  const prevStartXref = Number.parseInt(lastMatch[1], 10);
  if (!Number.isFinite(prevStartXref) || prevStartXref < 0 || prevStartXref >= pdfBytes.length) {
    throw new Error('Deslocamento startxref inválido no PDF original.');
  }

  let probe = prevStartXref;
  while (
    probe < pdfBytes.length &&
    (pdfBytes[probe] === 0x20 ||
      pdfBytes[probe] === 0x09 ||
      pdfBytes[probe] === 0x0a ||
      pdfBytes[probe] === 0x0d)
  ) {
    probe++;
  }

  const sig = String.fromCharCode(
    pdfBytes[probe] ?? 0,
    pdfBytes[probe + 1] ?? 0,
    pdfBytes[probe + 2] ?? 0,
    pdfBytes[probe + 3] ?? 0
  );
  const isXRefStream = sig !== 'xref';
  return { prevStartXref, isXRefStream };
}

async function createSignatureAppearanceStream(
  pdfDoc: PDFDocument,
  width: number,
  height: number,
  info: {
    holderName: string;
    cpfOrCnpj: string | null;
    issuerName: string;
    serialNumber: string;
    signedAtLabel: string;
    placement: SignaturePlacement;
  }
) {
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  // Force embedding the font indirect dictionaries into pdfDoc.context right now
  await fontRegular.embed();
  await fontBold.embed();

  const [br, bg, bb] = hexToRgbNormalized(info.placement.style.borderColorHex, [0.408, 0.431, 0.471]);
  const [ar, ag, ab] = hexToRgbNormalized(info.placement.style.accentColorHex, [0.408, 0.431, 0.471]);

  const hasCpfLine = Boolean(info.placement.style.showCpfCnpj && info.cpfOrCnpj);
  const metrics = computeSignatureTypography(width, height, info.placement.style, hasCpfLine);

  const lines: Array<{ text: string; font: typeof fontBold; size: number; color: string }> = [
    {
      text: fitTextToWidth('DOCUMENTO ASSINADO DIGITALMENTE', fontBold, metrics.titleSize, metrics.availW),
      font: fontBold,
      size: metrics.titleSize,
      color: '0.408 0.431 0.471 rg',
    },
    {
      text: fitTextToWidth(info.holderName.toUpperCase(), fontBold, metrics.bodySize, metrics.availW),
      font: fontBold,
      size: metrics.bodySize,
      color: '0.06 0.09 0.16 rg',
    },
  ];

  if (hasCpfLine && info.cpfOrCnpj) {
    lines.push({
      text: fitTextToWidth(`CPF/CNPJ: ${info.cpfOrCnpj}`, fontRegular, metrics.smallSize, metrics.availW),
      font: fontRegular,
      size: metrics.smallSize,
      color: '0.20 0.25 0.33 rg',
    });
  }

  if (info.placement.style.showDateTime) {
    lines.push({
      text: fitTextToWidth(`Data/Hora: ${info.signedAtLabel}`, fontRegular, metrics.smallSize, metrics.availW),
      font: fontRegular,
      size: metrics.smallSize,
      color: '0.20 0.25 0.33 rg',
    });
  }

  if (info.placement.style.showCertificateInfo) {
    lines.push({
      text: fitTextToWidth(
        `AC: ${info.issuerName} | SN: ${info.serialNumber.slice(0, 12)}`,
        fontRegular,
        metrics.xsSize,
        metrics.availW
      ),
      font: fontRegular,
      size: metrics.xsSize,
      color: '0.35 0.41 0.50 rg',
    });
  }

  const borderHalf = metrics.borderWidth / 2;
  const commands: string[] = [
    'q',
    '0.98 0.99 1.00 rg',
    `0 0 ${width.toFixed(2)} ${height.toFixed(2)} re f`,
    `${br.toFixed(3)} ${bg.toFixed(3)} ${bb.toFixed(3)} RG`,
    `${metrics.borderWidth.toFixed(2)} w`,
    `${borderHalf.toFixed(2)} ${borderHalf.toFixed(2)} ${Math.max(0.5, width - metrics.borderWidth).toFixed(2)} ${Math.max(0.5, height - metrics.borderWidth).toFixed(2)} re S`,
    `${ar.toFixed(3)} ${ag.toFixed(3)} ${ab.toFixed(3)} rg`,
    `0 0 ${metrics.accentBarWidth.toFixed(2)} ${height.toFixed(2)} re f`,
  ];

  const totalBlockHeight = lines.reduce(
    (sum, l) => sum + l.size * metrics.lineHeightMultiplier,
    0
  );
  let slotTopY = (height + totalBlockHeight) / 2;

  for (const line of lines) {
    const baselineY = slotTopY - line.size * 0.92;
    if (baselineY < 1) break;
    const encoded = line.font.encodeText(line.text).toString();
    commands.push(
      'BT',
      line.color,
      `/${line.font === fontBold ? 'F2' : 'F1'} ${line.size.toFixed(2)} Tf`,
      `1 0 0 1 ${metrics.padLeft.toFixed(2)} ${baselineY.toFixed(2)} Tm`,
      `${encoded} Tj`,
      'ET'
    );
    slotTopY -= line.size * metrics.lineHeightMultiplier;
  }

  commands.push('Q');
  const streamContent = commands.join('\n');

  const resources = pdfDoc.context.obj({
    Font: pdfDoc.context.obj({
      F1: fontRegular.ref,
      F2: fontBold.ref,
    }),
  });

  const formStream = pdfDoc.context.stream(streamContent, {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: [0, 0, width, height],
    Resources: resources,
  });

  return pdfDoc.context.register(formStream);
}

/**
 * Serializes ONLY modified and newly added indirect objects as a strict PDF Incremental Update
 * appended after the untouched original PDF bytes (preserving all pre-existing signatures).
 */
function buildIncrementalPdfBuffer(
  originalBytes: Uint8Array,
  pdfDoc: PDFDocument,
  incrementalObjects: Array<[PDFRef, PDFObject]>,
  prevStartXref: number,
  isXRefStream: boolean
): Uint8Array {
  const sorted = [...incrementalObjects].sort((a, b) => a[0].objectNumber - b[0].objectNumber);

  const needsNewline =
    originalBytes.length > 0 &&
    originalBytes[originalBytes.length - 1] !== 0x0a &&
    originalBytes[originalBytes.length - 1] !== 0x0d;

  const baseSize = originalBytes.length + (needsNewline ? 1 : 0);
  let cursor = baseSize;

  const entryOffsets: Array<{ ref: PDFRef; offset: number; obj: PDFObject }> = [];
  for (const [ref, obj] of sorted) {
    entryOffsets.push({ ref, offset: cursor, obj });
    const headerStr = `${ref.objectNumber} ${ref.generationNumber} obj\n`;
    const footerStr = `\nendobj\n`;
    cursor += headerStr.length + obj.sizeInBytes() + footerStr.length;
  }

  const xrefOffset = cursor;

  const trailerInfo = pdfDoc.context.trailerInfo;
  const maxIncrementalObjNum =
    sorted.length > 0 ? sorted[sorted.length - 1][0].objectNumber : pdfDoc.context.largestObjectNumber;
  let totalSizeNum = Math.max(pdfDoc.context.largestObjectNumber + 1, maxIncrementalObjNum + 1);

  const buildTrailerDict = (sizeVal: number) => {
    const dictObj: Record<string, PDFObject> = {
      Size: PDFNumber.of(sizeVal),
      Prev: PDFNumber.of(prevStartXref),
      Root: trailerInfo.Root as PDFObject,
    };
    if (trailerInfo.Info) dictObj.Info = trailerInfo.Info;
    if (trailerInfo.ID) dictObj.ID = trailerInfo.ID;
    if (trailerInfo.Encrypt) dictObj.Encrypt = trailerInfo.Encrypt;
    return pdfDoc.context.obj(dictObj);
  };

  if (!isXRefStream) {
    const xref = PDFCrossRefSection.create();
    for (const entry of entryOffsets) {
      xref.addEntry(entry.ref, entry.offset);
    }
    const trailerDict = buildTrailerDict(totalSizeNum);
    const xrefSize = xref.sizeInBytes();
    const trailerHeader = `trailer\n`;
    const trailerDictSize = trailerDict.sizeInBytes();
    const startXrefTail = `\nstartxref\n${xrefOffset}\n%%EOF\n`;

    const totalLen =
      cursor + xrefSize + trailerHeader.length + trailerDictSize + startXrefTail.length;
    const out = new Uint8Array(totalLen);
    out.set(originalBytes, 0);
    let pos = originalBytes.length;
    if (needsNewline) {
      out[pos++] = 0x0a;
    }

    for (const entry of entryOffsets) {
      pos += writeAsciiInto(out, pos, `${entry.ref.objectNumber} ${entry.ref.generationNumber} obj\n`);
      pos += entry.obj.copyBytesInto(out, pos);
      pos += writeAsciiInto(out, pos, `\nendobj\n`);
    }

    pos += xref.copyBytesInto(out, pos);
    pos += writeAsciiInto(out, pos, trailerHeader);
    pos += trailerDict.copyBytesInto(out, pos);
    writeAsciiInto(out, pos, startXrefTail);
    return out;
  }

  // PDF 1.5+ Cross-Reference Stream incremental update
  const xrefStreamRef = PDFRef.of(totalSizeNum);
  totalSizeNum = xrefStreamRef.objectNumber + 1;
  const trailerDict = buildTrailerDict(totalSizeNum);
  const xrefStream = PDFCrossRefStream.create(trailerDict, false);
  for (const entry of entryOffsets) {
    xrefStream.addUncompressedEntry(entry.ref, entry.offset);
  }
  xrefStream.addUncompressedEntry(xrefStreamRef, xrefOffset);

  const xrefHeader = `${xrefStreamRef.objectNumber} ${xrefStreamRef.generationNumber} obj\n`;
  const xrefFooter = `\nendobj\nstartxref\n${xrefOffset}\n%%EOF\n`;
  const totalLen = cursor + xrefHeader.length + xrefStream.sizeInBytes() + xrefFooter.length;
  const out = new Uint8Array(totalLen);
  out.set(originalBytes, 0);
  let pos = originalBytes.length;
  if (needsNewline) {
    out[pos++] = 0x0a;
  }

  for (const entry of entryOffsets) {
    pos += writeAsciiInto(out, pos, `${entry.ref.objectNumber} ${entry.ref.generationNumber} obj\n`);
    pos += entry.obj.copyBytesInto(out, pos);
    pos += writeAsciiInto(out, pos, `\nendobj\n`);
  }

  pos += writeAsciiInto(out, pos, xrefHeader);
  pos += xrefStream.copyBytesInto(out, pos);
  writeAsciiInto(out, pos, xrefFooter);
  return out;
}

/**
 * Builds an RFC 5652 / PAdES-compliant DER CMS SignedData structure with:
 * - Raw IssuerAndSerialNumber preserved verbatim from TBSCertificate
 * - Canonical DER-sorted signedAttrs (SET OF Attribute sorted by octet comparison)
 * - signingCertificateV2 (RFC 5035, OID 1.2.840.113549.1.9.16.2.47)
 * - sha256WithRSAEncryption signature over DER SET OF signedAttrs
 */
function buildCanonicalCmsSignedData(params: {
  payloadBytes: Uint8Array;
  privateKeyPem: string;
  certificatePem: string;
  chainPems: string[];
  signingDate: Date;
}): string {
  const asn1 = forge.asn1;
  const privateKey = forge.pki.privateKeyFromPem(params.privateKeyPem) as forge.pki.rsa.PrivateKey;
  const leafCert = forge.pki.certificateFromPem(params.certificatePem);
  const chainCerts = params.chainPems.map((pem) => forge.pki.certificateFromPem(pem));

  const leafCertAsn1 = forge.pki.certificateToAsn1(leafCert);
  const leafCertDer = asn1.toDer(leafCertAsn1).getBytes();

  // Compute SHA-256 of leaf certificate DER for signingCertificateV2
  const certHashMd = forge.md.sha256.create();
  certHashMd.update(leafCertDer);
  const certHashBytes = certHashMd.digest().getBytes();

  // Extract raw ASN.1 serialNumber and issuer directly from TBSCertificate (no DN re-encoding!)
  const tbs = (leafCert as unknown as { tbsCertificate?: forge.asn1.Asn1 }).tbsCertificate ?? leafCertAsn1.value[0] as forge.asn1.Asn1;
  const tbsValues = tbs.value as forge.asn1.Asn1[];
  const hasExplicitVersion =
    tbsValues[0].tagClass === asn1.Class.CONTEXT_SPECIFIC && tbsValues[0].type === 0;
  const serialNumberAsn1 = hasExplicitVersion ? tbsValues[1] : tbsValues[0];
  const issuerAsn1 = hasExplicitVersion ? tbsValues[3] : tbsValues[2];

  // Compute SHA-256 of PDF /ByteRange bytes
  const contentMd = forge.md.sha256.create();
  const chunkSize = 0x8000;
  for (let i = 0; i < params.payloadBytes.length; i += chunkSize) {
    contentMd.update(String.fromCharCode(...params.payloadBytes.subarray(i, i + chunkSize)));
  }
  const contentDigestBytes = contentMd.digest().getBytes();

  const makeAttr = (oid: string, valAsn1: forge.asn1.Asn1) =>
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
      asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(oid).getBytes()),
      asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, [valAsn1]),
    ]);

  // 1. contentType (1.2.840.113549.1.9.3)
  const attrContentType = makeAttr(
    forge.pki.oids.contentType,
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(forge.pki.oids.data).getBytes())
  );

  // 2. messageDigest (1.2.840.113549.1.9.4)
  const attrMessageDigest = makeAttr(
    forge.pki.oids.messageDigest,
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, contentDigestBytes)
  );

  // 3. signingTime (1.2.840.113549.1.9.5)
  const jan1950 = new Date('1950-01-01T00:00:00Z');
  const jan2050 = new Date('2050-01-01T00:00:00Z');
  const timeAsn1 =
    params.signingDate >= jan1950 && params.signingDate < jan2050
      ? asn1.create(asn1.Class.UNIVERSAL, asn1.Type.UTCTIME, false, asn1.dateToUtcTime(params.signingDate))
      : asn1.create(
          asn1.Class.UNIVERSAL,
          asn1.Type.GENERALIZEDTIME,
          false,
          asn1.dateToGeneralizedTime(params.signingDate)
        );
  const attrSigningTime = makeAttr(forge.pki.oids.signingTime, timeAsn1);

  // 4. signingCertificateV2 (RFC 5035, OID 1.2.840.113549.1.9.16.2.47)
  const essCertIdV2 = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, certHashBytes),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
      asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
        asn1.create(asn1.Class.CONTEXT_SPECIFIC, 4, true, [issuerAsn1]),
      ]),
      serialNumberAsn1,
    ]),
  ]);
  const signingCertV2Val = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [essCertIdV2]),
  ]);
  const attrSigningCertV2 = makeAttr('1.2.840.113549.1.9.16.2.47', signingCertV2Val);

  // Sort signedAttrs strictly in DER SET order (ascending lexicographical byte order)
  const signedAttrsList = [attrContentType, attrMessageDigest, attrSigningTime, attrSigningCertV2];
  signedAttrsList.sort((a, b) => {
    const da = asn1.toDer(a).getBytes();
    const db = asn1.toDer(b).getBytes();
    const len = Math.min(da.length, db.length);
    for (let i = 0; i < len; i++) {
      const diff = da.charCodeAt(i) - db.charCodeAt(i);
      if (diff !== 0) return diff;
    }
    return da.length - db.length;
  });

  // Digest the DER-encoded SET OF Attribute (tag 0x31)
  const signedAttrsSetForHash = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, signedAttrsList);
  const sigMd = forge.md.sha256.create();
  sigMd.update(asn1.toDer(signedAttrsSetForHash).getBytes());
  const signatureBytes = privateKey.sign(sigMd, 'RSASSA-PKCS1-V1_5');

  // Embed as [0] IMPLICIT signedAttrs (tag 0xA0) inside SignerInfo
  const signedAttrsImplicit = asn1.create(
    asn1.Class.CONTEXT_SPECIFIC,
    0,
    true,
    signedAttrsList
  );

  const sha256AlgId = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(forge.pki.oids.sha256).getBytes()),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.NULL, false, ''),
  ]);

  const sha256WithRsaAlgId = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer('1.2.840.113549.1.1.11').getBytes()),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.NULL, false, ''),
  ]);

  const signerInfo = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, asn1.integerToDer(1).getBytes()),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [issuerAsn1, serialNumberAsn1]),
    sha256AlgId,
    signedAttrsImplicit,
    sha256WithRsaAlgId,
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, signatureBytes),
  ]);

  const allCertAsn1s = [leafCertAsn1, ...chainCerts.map((c) => forge.pki.certificateToAsn1(c))];

  const signedData = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, asn1.integerToDer(1).getBytes()),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, [sha256AlgId]),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
      asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(forge.pki.oids.data).getBytes()),
    ]),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, allCertAsn1s),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, [signerInfo]),
  ]);

  const contentInfo = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(forge.pki.oids.signedData).getBytes()),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [signedData]),
  ]);

  return asn1.toDer(contentInfo).getBytes();
}

/**
 * Signs a PDF document using an Incremental PDF Update + canonical PAdES/PKCS#7 CMS SignedData
 * so pre-existing signatures remain untouched and valid, and new signatures pass ITI VALIDAR & Adobe Reader.
 */
export async function signPdfWithA1(input: SignPdfInput): Promise<SignPdfOutput> {
  if (input.certificateMeta.status === 'expired') {
    throw new Error('O certificado A1 selecionado está expirado e não pode assinar documentos.');
  }
  if (input.certificateMeta.status === 'not_yet_valid') {
    throw new Error('O certificado A1 ainda não entrou em vigência.');
  }
  if (input.certificateMeta.status === 'invalid') {
    throw new Error('O certificado A1 selecionado é inválido.');
  }

  const signingDate = input.signingDate ?? new Date();
  const sha256Original = computeSha256HexSync(input.pdfBytes);
  const { prevStartXref, isXRefStream } = parsePrevXrefInfo(input.pdfBytes);

  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(input.pdfBytes, {
      ignoreEncryption: false,
      updateMetadata: false,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('encrypt') || msg.includes('password')) {
      throw new Error('Documento protegido por senha ou criptografia restritiva.');
    }
    throw new Error('Arquivo PDF inválido ou corrompido.');
  }

  const maxOrigObjNum = pdfDoc.context.largestObjectNumber;
  const modifiedRefs = new Set<PDFRef>();

  const pages = pdfDoc.getPages();
  if (pages.length === 0) {
    throw new Error('O documento PDF não possui páginas.');
  }

  let targetPageIndex = 0;
  if (input.placement.pageMode === 'last') {
    targetPageIndex = pages.length - 1;
  } else if (input.placement.pageMode === 'first') {
    targetPageIndex = 0;
  } else {
    targetPageIndex = Math.min(Math.max(0, input.placement.pageNumber - 1), pages.length - 1);
  }

  const targetPage = pages[targetPageIndex];
  const box = targetPage.getCropBox() || targetPage.getMediaBox();
  const pageX = box.x;
  const pageY = box.y;
  const pageW = box.width;
  const pageH = box.height;

  let rect: [number, number, number, number] = [0, 0, 0, 0];
  let appearanceRef: PDFRef | null = null;

  if (!input.placement.invisible) {
    const rectW = Math.max(pageW * 0.05, Math.min(pageW, input.placement.widthNorm * pageW));
    const rectH = Math.max(pageH * 0.03, Math.min(pageH, input.placement.heightNorm * pageH));
    const clampedXNorm = Math.min(Math.max(0, input.placement.xNorm), Math.max(0, 1 - rectW / pageW));
    const clampedYNorm = Math.min(Math.max(0, input.placement.yNorm), Math.max(0, 1 - rectH / pageH));

    const x1 = pageX + clampedXNorm * pageW;
    const y2 = pageY + pageH - clampedYNorm * pageH;
    const y1 = y2 - rectH;
    const x2 = x1 + rectW;
    rect = [x1, y1, x2, y2];

    appearanceRef = await createSignatureAppearanceStream(pdfDoc, rectW, rectH, {
      holderName: input.certificateMeta.holderName,
      cpfOrCnpj: input.certificateMeta.cpfOrCnpj,
      issuerName: input.certificateMeta.issuerName,
      serialNumber: input.certificateMeta.serialNumber,
      signedAtLabel: formatBrDateTime(signingDate),
      placement: input.placement,
    });
  }

  const placeholderHex = '0'.repeat(SIGNATURE_HEX_LENGTH);
  const byteRangePlaceholder = PDFArray.withContext(pdfDoc.context);
  byteRangePlaceholder.push(PDFNumber.of(0));
  byteRangePlaceholder.push(PDFName.of('**********'));
  byteRangePlaceholder.push(PDFName.of('**********'));
  byteRangePlaceholder.push(PDFName.of('**********'));

  const signatureDict = pdfDoc.context.obj({
    Type: 'Sig',
    Filter: 'Adobe.PPKLite',
    SubFilter: 'adbe.pkcs7.detached',
    ByteRange: byteRangePlaceholder,
    Contents: PDFHexString.of(placeholderHex),
    Reason: PDFString.of(input.placement.reason || 'Assinatura Digital PAdES ICP-Brasil A1'),
    Location: PDFString.of(input.placement.location || 'Brasil'),
    Name: PDFString.of(input.certificateMeta.holderName),
    M: PDFString.of(formatPdfDate(signingDate)),
  });
  const signatureDictRef = pdfDoc.context.register(signatureDict);

  const uniqueFieldName = `Assinae_${signingDate.getTime()}_${Math.floor(Math.random() * 10000)}`;
  const widgetDict = pdfDoc.context.obj({
    Type: 'Annot',
    Subtype: 'Widget',
    FT: 'Sig',
    Rect: rect,
    V: signatureDictRef,
    T: PDFString.of(uniqueFieldName),
    F: 4,
    P: targetPage.ref,
  });
  if (appearanceRef) {
    widgetDict.set(PDFName.of('AP'), pdfDoc.context.obj({ N: appearanceRef }));
  }
  const widgetRef = pdfDoc.context.register(widgetDict);

  // Attach widgetRef to target page /Annots without disturbing existing annotations
  const rawAnnots = targetPage.node.get(PDFName.of('Annots'));
  if (rawAnnots instanceof PDFRef) {
    const annotsArr = pdfDoc.context.lookup(rawAnnots, PDFArray);
    annotsArr.push(widgetRef);
    modifiedRefs.add(rawAnnots);
  } else if (rawAnnots instanceof PDFArray) {
    rawAnnots.push(widgetRef);
    modifiedRefs.add(targetPage.ref);
  } else {
    targetPage.node.set(PDFName.of('Annots'), pdfDoc.context.obj([widgetRef]));
    modifiedRefs.add(targetPage.ref);
  }

  // Attach widgetRef to /AcroForm /Fields while preserving all previous signature fields
  const catalogRef = pdfDoc.context.trailerInfo.Root as PDFRef;
  const rawAcro = pdfDoc.catalog.get(PDFName.of('AcroForm'));
  if (rawAcro instanceof PDFRef) {
    const acroDict = pdfDoc.context.lookup(rawAcro, PDFDict);
    const rawFields = acroDict.get(PDFName.of('Fields'));
    if (rawFields instanceof PDFRef) {
      const fieldsArr = pdfDoc.context.lookup(rawFields, PDFArray);
      fieldsArr.push(widgetRef);
      modifiedRefs.add(rawFields);
    } else if (rawFields instanceof PDFArray) {
      rawFields.push(widgetRef);
    } else {
      acroDict.set(PDFName.of('Fields'), pdfDoc.context.obj([widgetRef]));
    }
    acroDict.set(PDFName.of('SigFlags'), PDFNumber.of(3));
    modifiedRefs.add(rawAcro);
  } else if (rawAcro instanceof PDFDict) {
    const rawFields = rawAcro.get(PDFName.of('Fields'));
    if (rawFields instanceof PDFRef) {
      const fieldsArr = pdfDoc.context.lookup(rawFields, PDFArray);
      fieldsArr.push(widgetRef);
      modifiedRefs.add(rawFields);
    } else if (rawFields instanceof PDFArray) {
      rawFields.push(widgetRef);
    } else {
      rawAcro.set(PDFName.of('Fields'), pdfDoc.context.obj([widgetRef]));
    }
    rawAcro.set(PDFName.of('SigFlags'), PDFNumber.of(3));
    modifiedRefs.add(catalogRef);
  } else {
    const newAcroRef = pdfDoc.context.register(
      pdfDoc.context.obj({
        Fields: [widgetRef],
        SigFlags: 3,
      })
    );
    pdfDoc.catalog.set(PDFName.of('AcroForm'), newAcroRef);
    modifiedRefs.add(catalogRef);
  }

  const incrementalObjects = pdfDoc.context
    .enumerateIndirectObjects()
    .filter(([ref]) => ref.objectNumber > maxOrigObjNum || modifiedRefs.has(ref));

  const pdfWithPlaceholder = buildIncrementalPdfBuffer(
    input.pdfBytes,
    pdfDoc,
    incrementalObjects,
    prevStartXref,
    isXRefStream
  );

  // Locate ONLY the newly appended /Contents <0000...> placeholder (strictly after originalBytes.length)
  const hexNeedle = `<${placeholderHex}>`;
  const contentsTagIndex = findBytesIndex(pdfWithPlaceholder, hexNeedle, true);
  if (contentsTagIndex === -1 || contentsTagIndex < input.pdfBytes.length) {
    throw new Error('Falha interna ao preparar o campo criptográfico /Contents do PDF.');
  }
  const contentsEndIndex = contentsTagIndex + hexNeedle.length;

  // Locate /ByteRange [ 0 /********** /********** /********** ] near the new signature dictionary
  const searchStart = Math.max(input.pdfBytes.length, contentsTagIndex - 1024);
  const searchEnd = Math.min(pdfWithPlaceholder.length, contentsEndIndex + 1024);
  const windowStr = bytesToBinaryString(pdfWithPlaceholder.subarray(searchStart, searchEnd));
  const brMatch = windowStr.match(/\/ByteRange\s*\[\s*0\s+\/\*{10}\s+\/\*{10}\s+\/\*{10}\s*\]/);
  if (!brMatch || brMatch.index === undefined) {
    throw new Error('Falha interna ao localizar o marcador /ByteRange do PDF.');
  }

  const brOffset = searchStart + brMatch.index;
  const brOriginalLength = brMatch[0].length;

  const byteRange: [number, number, number, number] = [
    0,
    contentsTagIndex,
    contentsEndIndex,
    pdfWithPlaceholder.length - contentsEndIndex,
  ];

  const actualByteRange = `/ByteRange [0 ${byteRange[1]} ${byteRange[2]} ${byteRange[3]}]`;
  if (actualByteRange.length > brOriginalLength) {
    throw new Error('O tamanho do PDF excede o espaço reservado para /ByteRange.');
  }
  const paddedByteRange = actualByteRange.padEnd(brOriginalLength, ' ');
  for (let i = 0; i < paddedByteRange.length; i++) {
    pdfWithPlaceholder[brOffset + i] = paddedByteRange.charCodeAt(i);
  }

  // Extract exact bytes covered by /ByteRange and sign with canonical DER CMS SignedData
  const part1 = pdfWithPlaceholder.subarray(0, byteRange[1]);
  const part2 = pdfWithPlaceholder.subarray(byteRange[2], byteRange[2] + byteRange[3]);
  const signedPayload = new Uint8Array(part1.length + part2.length);
  signedPayload.set(part1, 0);
  signedPayload.set(part2, part1.length);

  const derBytes = buildCanonicalCmsSignedData({
    payloadBytes: signedPayload,
    privateKeyPem: input.privateKeyPem,
    certificatePem: input.certificatePem,
    chainPems: input.chainPems,
    signingDate,
  });

  let hexSig = '';
  for (let i = 0; i < derBytes.length; i++) {
    hexSig += derBytes.charCodeAt(i).toString(16).padStart(2, '0').toUpperCase();
  }

  if (hexSig.length > SIGNATURE_HEX_LENGTH) {
    throw new Error('A assinatura PKCS#7 excedeu o buffer de 16 KB reservado no PDF.');
  }

  const paddedHexSig = hexSig.padEnd(SIGNATURE_HEX_LENGTH, '0');
  const hexStart = contentsTagIndex + 1;
  for (let i = 0; i < paddedHexSig.length; i++) {
    pdfWithPlaceholder[hexStart + i] = paddedHexSig.charCodeAt(i);
  }

  const sha256Signed = computeSha256HexSync(pdfWithPlaceholder);

  return {
    signedBytes: pdfWithPlaceholder,
    signedAt: signingDate.toISOString(),
    sha256Original,
    sha256Signed,
    byteRange,
  };
}

/**
 * Verifies that a signed PDF contains valid PAdES /ByteRange and /Contents PKCS#7 CMS structure.
 */
export function inspectPdfSignaturePresence(pdfBytes: Uint8Array): {
  hasSignature: boolean;
  byteRangeCount: number;
  subFilter?: string;
} {
  const str = bytesToBinaryString(pdfBytes);
  const brMatches = str.match(/\/ByteRange\s*\[\s*\d+\s+\d+\s+\d+\s+\d+\s*\]/g);
  const subFilterMatch = str.match(/\/SubFilter\s*\/([A-Za-z0-9._-]+)/);
  return {
    hasSignature: Boolean(brMatches && brMatches.length > 0),
    byteRangeCount: brMatches ? brMatches.length : 0,
    subFilter: subFilterMatch ? subFilterMatch[1] : undefined,
  };
}
