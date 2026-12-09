import forge from 'node-forge';
import type { CertificateMetadata, CertificateModality, CertificateStatus } from '../../types/domain';

export interface ParsedPfxBundle {
  metadata: Omit<CertificateMetadata, 'id' | 'modality' | 'alias' | 'createdAt' | 'ownerUserId' | 'allowedUserIds'>;
  privateKeyPem: string;
  certificatePem: string;
  chainPems: string[];
}

function uint8ToBinaryString(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...sub));
  }
  return parts.join('');
}

function decodeAttrValue(val: unknown): string {
  if (typeof val === 'string') return val;
  return '';
}

function formatCpf(digits: string): string {
  if (digits.length !== 11) return digits;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

function formatCnpj(digits: string): string {
  if (digits.length !== 14) return digits;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
}

/**
 * Extracts ICP-Brasil CPF or CNPJ from SubjectAltName OIDs (2.16.76.1.3.1 / 2.16.76.1.3.3)
 * or Common Name suffix (e.g., "FULANO DE TAL:12345678901").
 */
function extractIcpBrasilTaxId(cert: forge.pki.Certificate): {
  cpfOrCnpj: string | null;
  documentType: 'e-CPF' | 'e-CNPJ' | 'A1' | 'Teste';
} {
  try {
    const sanExt = cert.getExtension('subjectAltName') as {
      altNames?: Array<{ type: number; value?: string; oid?: string }>;
    } | null;

    if (sanExt?.altNames) {
      for (const alt of sanExt.altNames) {
        // OtherName OID 2.16.76.1.3.1 (Pessoa Fisica: DDMMYYYY + CPF(11) + PIS + RG)
        if (alt.oid === '2.16.76.1.3.1' && typeof alt.value === 'string') {
          const ascii = alt.value.replace(/[^\d]/g, '');
          if (ascii.length >= 19) {
            const cpf = ascii.slice(8, 19);
            if (/^\d{11}$/.test(cpf) && cpf !== '00000000000') {
              return { cpfOrCnpj: formatCpf(cpf), documentType: 'e-CPF' };
            }
          }
        }
        // OtherName OID 2.16.76.1.3.3 (Pessoa Juridica: CNPJ(14))
        if (alt.oid === '2.16.76.1.3.3' && typeof alt.value === 'string') {
          const ascii = alt.value.replace(/[^\d]/g, '');
          if (ascii.length >= 14) {
            const cnpj = ascii.slice(0, 14);
            if (/^\d{14}$/.test(cnpj)) {
              return { cpfOrCnpj: formatCnpj(cnpj), documentType: 'e-CNPJ' };
            }
          }
        }
      }
    }
  } catch {
    // Ignore malformed SAN extension and fall back to CN parsing
  }

  const cnAttr = cert.subject.getField('CN');
  const cnVal = decodeAttrValue(cnAttr?.value);
  const match = cnVal.match(/:(\d{11}|\d{14})$/);
  if (match) {
    const digits = match[1];
    if (digits.length === 11) {
      return { cpfOrCnpj: formatCpf(digits), documentType: 'e-CPF' };
    }
    if (digits.length === 14) {
      return { cpfOrCnpj: formatCnpj(digits), documentType: 'e-CNPJ' };
    }
  }

  return { cpfOrCnpj: null, documentType: 'A1' };
}

export function computeCertificateStatus(validFrom: Date, validTo: Date): CertificateStatus {
  const now = new Date();
  if (Number.isNaN(validFrom.getTime()) || Number.isNaN(validTo.getTime())) {
    return 'invalid';
  }
  if (now < validFrom) return 'not_yet_valid';
  if (now > validTo) return 'expired';
  return 'valid';
}

export function parsePfxCertificate(pfxBytes: Uint8Array, password: string): ParsedPfxBundle {
  if (!pfxBytes || pfxBytes.length < 32) {
    throw new Error('Arquivo de certificado inválido ou vazio.');
  }

  let asn1: forge.asn1.Asn1;
  try {
    const der = uint8ToBinaryString(pfxBytes);
    asn1 = forge.asn1.fromDer(der);
  } catch {
    throw new Error('Estrutura PKCS#12 (.PFX/.P12) corrompida ou incompatível.');
  }

  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password);
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('mac') || msg.includes('password') || msg.includes('decrypt')) {
      throw new Error('Senha do certificado incorreta ou integridade PKCS#12 inválida.');
    }
    throw new Error('Não foi possível abrir o arquivo .PFX/.P12. Verifique o arquivo e a senha.');
  }

  const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[
    forge.pki.oids.pkcs8ShroudedKeyBag
  ] || [];
  const plainKeyBags = p12.getBags({ bagType: forge.pki.oids.keyBag })[
    forge.pki.oids.keyBag
  ] || [];
  const allKeyBags = [...keyBags, ...plainKeyBags];

  if (allKeyBags.length === 0 || !allKeyBags[0].key) {
    throw new Error('O certificado A1 não contém uma chave privada utilizável.');
  }

  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[
    forge.pki.oids.certBag
  ] || [];
  const certs = certBags
    .map((bag) => bag.cert)
    .filter((c): c is forge.pki.Certificate => Boolean(c));

  if (certs.length === 0) {
    throw new Error('Nenhum certificado X.509 encontrado no arquivo .PFX/.P12.');
  }

  // Match the leaf certificate corresponding to the private key
  const privateKey = allKeyBags[0].key as forge.pki.rsa.PrivateKey;
  let leafCert = certs[0];
  if (privateKey.n) {
    const matched = certs.find((c) => {
      const pub = c.publicKey as forge.pki.rsa.PublicKey;
      return pub?.n && pub.n.compareTo(privateKey.n) === 0;
    });
    if (matched) leafCert = matched;
  }

  const cnAttr = leafCert.subject.getField('CN');
  const rawCn = decodeAttrValue(cnAttr?.value) || 'Titular Desconhecido';
  const holderName = rawCn.replace(/:(\d{11}|\d{14})$/, '').trim();

  const issuerCnAttr = leafCert.issuer.getField('CN');
  const issuerOrgAttr = leafCert.issuer.getField('O');
  const issuerName =
    decodeAttrValue(issuerCnAttr?.value) ||
    decodeAttrValue(issuerOrgAttr?.value) ||
    'Autoridade Certificadora Desconhecida';

  const { cpfOrCnpj, documentType } = extractIcpBrasilTaxId(leafCert);
  const isSelfSigned =
    leafCert.subject.hash === leafCert.issuer.hash &&
    leafCert.verify(leafCert);

  const validFrom = leafCert.validity.notBefore;
  const validTo = leafCert.validity.notAfter;
  const status = computeCertificateStatus(validFrom, validTo);

  const certDer = forge.asn1.toDer(forge.pki.certificateToAsn1(leafCert)).getBytes();
  const md = forge.md.sha256.create();
  md.update(certDer);
  const fingerprintSha256 = md.digest().toHex().toUpperCase();

  const privateKeyPem = forge.pki.privateKeyToPem(privateKey);
  const certificatePem = forge.pki.certificateToPem(leafCert);
  const chainPems = certs
    .filter((c) => c !== leafCert)
    .map((c) => forge.pki.certificateToPem(c));

  return {
    metadata: {
      holderName,
      cpfOrCnpj,
      documentType: isSelfSigned && !cpfOrCnpj ? 'Teste' : documentType,
      issuerName,
      serialNumber: leafCert.serialNumber.toUpperCase(),
      validFrom: validFrom.toISOString(),
      validTo: validTo.toISOString(),
      status,
      isSelfSigned,
      fingerprintSha256,
    },
    privateKeyPem,
    certificatePem,
    chainPems,
  };
}

export function buildCertificateMetadata(
  parsed: ParsedPfxBundle,
  modality: CertificateModality,
  alias?: string,
  extra?: Partial<CertificateMetadata>
): CertificateMetadata {
  return {
    id: crypto.randomUUID(),
    modality,
    alias: alias?.trim() || parsed.metadata.holderName,
    ...parsed.metadata,
    createdAt: new Date().toISOString(),
    ...extra,
  };
}

/**
 * Generates a real RSA-2048 X.509 self-signed A1 (.p12) test certificate for local validation
 * and testing of PAdES cryptographic pipelines without a production ICP-Brasil token.
 */
export function generateTestA1Pfx(options: {
  holderName: string;
  cpfDigits: string;
  password: string;
  validityDays?: number;
}): Uint8Array {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber =
    '01' +
    Array.from({ length: 14 }, () => Math.floor(Math.random() * 16).toString(16))
      .join('')
      .toUpperCase();

  const now = new Date();
  const end = new Date(now.getTime() + (options.validityDays ?? 365) * 86400_000);
  cert.validity.notBefore = now;
  cert.validity.notAfter = end;

  const cleanDigits = options.cpfDigits.replace(/\D/g, '').slice(0, 14) || '00000000000';
  const attrs = [
    { name: 'commonName', value: `${options.holderName.trim()}:${cleanDigits}` },
    { name: 'countryName', value: 'BR' },
    { name: 'organizationName', value: 'Assinaê Ambiente de Homologacao' },
    { shortName: 'OU', value: 'Certificado de Teste (Nao ICP-Brasil)' },
  ];

  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    {
      name: 'keyUsage',
      digitalSignature: true,
      nonRepudiation: true,
    },
    {
      name: 'extKeyUsage',
      emailProtection: true,
      codeSigning: false,
    },
    { name: 'subjectKeyIdentifier' },
  ]);

  cert.sign(keys.privateKey, forge.md.sha256.create());

  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(
    keys.privateKey,
    [cert],
    options.password,
    { algorithm: '3des', friendlyName: options.holderName }
  );
  const derBytes = forge.asn1.toDer(p12Asn1).getBytes();
  const out = new Uint8Array(derBytes.length);
  for (let i = 0; i < derBytes.length; i++) {
    out[i] = derBytes.charCodeAt(i);
  }
  return out;
}
