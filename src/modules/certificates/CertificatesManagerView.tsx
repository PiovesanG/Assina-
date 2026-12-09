import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Upload,
  Trash2,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Lock,
  Users,
  Wrench,
} from 'lucide-react';
import type { CertificateMetadata, CertificateModality, UserAccount } from '../../types/domain';
import {
  deleteCentralizedCertificate,
  fetchCentralizedCertificates,
  fetchUsers,
  importCentralizedCertificate,
  updateCentralizedCertificatePermissions,
} from '../authentication/apiClient';
import { generateTestA1Pfx } from './icpBrasilParser';
import {
  deleteLocalCertificate,
  listLocalCertificates,
  saveLocalCertificate,
} from './localVault';

interface CertificatesManagerViewProps {
  currentUser: UserAccount;
  selectedCertificate: CertificateMetadata | null;
  onSelectCertificate: (cert: CertificateMetadata | null) => void;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export const CertificatesManagerView: React.FC<CertificatesManagerViewProps> = ({
  currentUser,
  selectedCertificate,
  onSelectCertificate,
}) => {
  const [activeModality, setActiveModality] = useState<CertificateModality>(
    selectedCertificate?.modality ?? 'local'
  );
  const [localCerts, setLocalCerts] = useState<CertificateMetadata[]>([]);
  const [centralCerts, setCentralCerts] = useState<CertificateMetadata[]>([]);
  const [vaultMasterKeyConfigured, setVaultMasterKeyConfigured] = useState(true);
  const [users, setUsers] = useState<UserAccount[]>([]);

  const [pfxFile, setPfxFile] = useState<File | null>(null);
  const [pfxPassword, setPfxPassword] = useState('');
  const [devicePin, setDevicePin] = useState('');
  const [alias, setAlias] = useState('');
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);

  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Test Certificate Generator modal state
  const [showTestGen, setShowTestGen] = useState(false);
  const [testHolder, setTestHolder] = useState(currentUser.name);
  const [testCpf, setTestCpf] = useState('12345678909');
  const [testPassword, setTestPassword] = useState('123456');

  // Permissions editor state for Modalidade B
  const [editingPermsCertId, setEditingPermsCertId] = useState<string | null>(null);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);

  const refreshAll = async () => {
    const [locals, centralRes] = await Promise.all([
      listLocalCertificates(),
      fetchCentralizedCertificates(),
    ]);
    setLocalCerts(locals);
    setCentralCerts(centralRes.certificates);
    setVaultMasterKeyConfigured(centralRes.vaultMasterKeyConfigured);

    if (currentUser.role === 'admin') {
      try {
        const u = await fetchUsers();
        setUsers(u);
      } catch {
        // ignore
      }
    }
  };

  useEffect(() => {
    void refreshAll();
  }, [currentUser.role]);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!pfxFile) {
      setError('Selecione um arquivo .PFX ou .P12.');
      return;
    }
    if (!pfxPassword) {
      setError('Informe a senha do certificado A1.');
      return;
    }

    setImporting(true);
    try {
      const bytes = new Uint8Array(await pfxFile.arrayBuffer());
      if (activeModality === 'local') {
        if (devicePin.length < 4) {
          throw new Error('Defina um PIN local (mínimo 4 dígitos/caracteres) para proteger o cofre do dispositivo.');
        }
        const saved = await saveLocalCertificate({
          pfxBytes: bytes,
          pfxPassword,
          devicePin,
          alias,
          replaceId: replaceTargetId ?? undefined,
        });
        onSelectCertificate(saved);
        setSuccessMsg(`Certificado local de ${saved.holderName} armazenado com criptografia AES-GCM neste dispositivo.`);
      } else {
        const saved = await importCentralizedCertificate({
          pfxBase64: bytesToBase64(bytes),
          password: pfxPassword,
          alias,
          replaceId: replaceTargetId ?? undefined,
        });
        onSelectCertificate(saved);
        setSuccessMsg(`Certificado centralizado de ${saved.holderName} salvo no cofre criptografado do servidor.`);
      }

      setPfxFile(null);
      setPfxPassword('');
      setDevicePin('');
      setAlias('');
      setReplaceTargetId(null);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao importar certificado A1.');
    } finally {
      setImporting(false);
    }
  };

  const handleCreateTestCert = async () => {
    setError(null);
    setSuccessMsg(null);
    setImporting(true);
    try {
      const pfxBytes = generateTestA1Pfx({
        holderName: testHolder || currentUser.name,
        cpfDigits: testCpf,
        password: testPassword || '123456',
      });
      if (activeModality === 'local') {
        const saved = await saveLocalCertificate({
          pfxBytes,
          pfxPassword: testPassword || '123456',
          devicePin: testPassword || '123456',
          alias: `${testHolder} (Teste A1)`,
        });
        onSelectCertificate(saved);
        setSuccessMsg(
          `Certificado A1 de teste gerado e salvo localmente (PIN de desbloqueio: ${testPassword || '123456'}).`
        );
      } else {
        const saved = await importCentralizedCertificate({
          pfxBase64: bytesToBase64(pfxBytes),
          password: testPassword || '123456',
          alias: `${testHolder} (Teste A1)`,
        });
        onSelectCertificate(saved);
        setSuccessMsg('Certificado A1 de teste gerado e protegido no cofre centralizado.');
      }
      setShowTestGen(false);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar certificado de teste.');
    } finally {
      setImporting(false);
    }
  };

  const handleRemove = async (cert: CertificateMetadata) => {
    setError(null);
    try {
      if (cert.modality === 'local') {
        await deleteLocalCertificate(cert.id);
      } else {
        await deleteCentralizedCertificate(cert.id);
      }
      if (selectedCertificate?.id === cert.id) {
        onSelectCertificate(null);
      }
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao remover certificado.');
    }
  };

  const handleSavePermissions = async (certId: string) => {
    setError(null);
    try {
      await updateCentralizedCertificatePermissions(certId, selectedUserIds);
      setEditingPermsCertId(null);
      setSuccessMsg('Permissões de operadores atualizadas.');
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao atualizar permissões.');
    }
  };

  const activeList = activeModality === 'local' ? localCerts : centralCerts;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Certificados Digitais A1 (.PFX / .P12)
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Gerencie certificados ICP-Brasil A1 tradicionais nas modalidades Local (dispositivo) ou Centralizada (servidor protegido).
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowTestGen((v) => !v)}
          className="min-h-11 px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-2 whitespace-nowrap cursor-pointer shrink-0"
        >
          <Wrench className="w-4 h-4 text-[#686e78]" />
          <span>Gerar Certificado A1 de Teste</span>
        </button>
      </div>

      {/* Modality Switcher */}
      <div className="inline-flex p-1 bg-slate-200/70 rounded-xl">
        <button
          type="button"
          onClick={() => {
            setActiveModality('local');
            setReplaceTargetId(null);
          }}
          className={`min-h-10 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            activeModality === 'local'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Modalidade A · Certificado Local (Dispositivo)
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveModality('centralized');
            setReplaceTargetId(null);
          }}
          className={`min-h-10 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            activeModality === 'centralized'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Modalidade B · Certificado Centralizado (Servidor)
        </button>
      </div>

      {/* Modality Explanation */}
      <div className="p-4 rounded-xl bg-white border border-slate-200 text-xs text-slate-600 leading-relaxed">
        {activeModality === 'local' ? (
          <p>
            <strong className="text-slate-900">Modalidade A (Local):</strong> O arquivo .PFX/.P12 é lido exclusivamente no navegador, criptografado com WebCrypto AES-256-GCM e protegido pelo seu PIN no armazenamento local deste dispositivo (IndexedDB). A chave privada nunca é enviada ao servidor.
          </p>
        ) : (
          <p>
            <strong className="text-slate-900">Modalidade B (Centralizado):</strong> A chave privada é criptografada em repouso no servidor (AES-256-GCM) e nunca retorna ao navegador. A senha do certificado não é armazenada em banco ou logs, e cada operação exige autorização expressa do operador permitido.
            {!vaultMasterKeyConfigured && (
              <span className="block mt-1.5 text-amber-700 font-medium">
                Nota de ambiente: VAULT_MASTER_KEY não está definida nas variáveis de ambiente; usando chave efêmera de sessão. Configure VAULT_MASTER_KEY em produção para persistência entre reinicializações.
              </span>
            )}
          </p>
        )}
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {showTestGen && (
        <div className="bg-white border border-slate-300 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Gerador de Certificado A1 (.P12) para Homologação
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Cria um certificado RSA-2048 X.509 real (autoassinado para testes técnicos do fluxo PAdES; não possui validade jurídica ICP-Brasil).
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nome do Titular</label>
              <input
                type="text"
                value={testHolder}
                onChange={(e) => setTestHolder(e.target.value)}
                className="w-full min-h-10 px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">CPF/CNPJ (apenas dígitos)</label>
              <input
                type="text"
                value={testCpf}
                onChange={(e) => setTestCpf(e.target.value)}
                className="w-full min-h-10 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Senha / PIN inicial</label>
              <input
                type="password"
                value={testPassword}
                onChange={(e) => setTestPassword(e.target.value)}
                className="w-full min-h-10 px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowTestGen(false)}
              className="min-h-10 px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handleCreateTestCert()}
              disabled={importing}
              className="min-h-10 px-4 py-2 bg-[#686e78] hover:bg-[#565b64] text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              {importing ? 'Gerando chave RSA-2048...' : `Gerar e Salvar em ${activeModality === 'local' ? 'Local' : 'Servidor'}`}
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Import Form */}
        <form
          onSubmit={handleImport}
          className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4 self-start"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              {replaceTargetId ? 'Substituir Certificado A1' : 'Importar Certificado .PFX / .P12'}
            </h3>
            {replaceTargetId && (
              <button
                type="button"
                onClick={() => setReplaceTargetId(null)}
                className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Cancelar substituição
              </button>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Arquivo do certificado (.pfx ou .p12)
            </label>
            <label className="flex items-center justify-between gap-2 min-h-11 px-3.5 py-2 border border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100 cursor-pointer text-xs text-slate-700">
              <span className="truncate">{pfxFile ? pfxFile.name : 'Selecionar arquivo .PFX / .P12'}</span>
              <Upload className="w-4 h-4 shrink-0 text-[#686e78]" />
              <input
                type="file"
                accept=".pfx,.p12,application/x-pkcs12"
                className="hidden"
                onChange={(e) => setPfxFile(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Senha do certificado A1
            </label>
            <input
              type="password"
              required
              value={pfxPassword}
              onChange={(e) => setPfxPassword(e.target.value)}
              placeholder="Senha do arquivo .PFX/.P12"
              className="w-full min-h-11 px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#686e78]"
            />
          </div>

          {activeModality === 'local' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                PIN de proteção no dispositivo
              </label>
              <input
                type="password"
                required
                minLength={4}
                value={devicePin}
                onChange={(e) => setDevicePin(e.target.value)}
                placeholder="PIN para desbloquear ao assinar (mín. 4 caracteres)"
                className="w-full min-h-11 px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#686e78]"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Identificação / Apelido (opcional)
            </label>
            <input
              type="text"
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder="Ex.: e-CNPJ Matriz"
              className="w-full min-h-11 px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#686e78]"
            />
          </div>

          <button
            type="submit"
            disabled={importing || (activeModality === 'centralized' && currentUser.role === 'auditor')}
            className="w-full min-h-11 px-4 py-2.5 bg-[#686e78] hover:bg-[#565b64] disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <Lock className="w-4 h-4" />
            <span>
              {importing
                ? 'Validando e criptografando...'
                : activeModality === 'local'
                  ? 'Importar para Dispositivo'
                  : 'Importar para Cofre Centralizado'}
            </span>
          </button>
        </form>

        {/* Certificates List */}
        <div className="lg:col-span-7 space-y-3">
          {activeList.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <ShieldCheck className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-700">
                Nenhum certificado {activeModality === 'local' ? 'local' : 'centralizado'} disponível
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Importe um arquivo .PFX / .P12 ao lado ou utilize o gerador de certificado de teste.
              </p>
            </div>
          ) : (
            activeList.map((cert) => {
              const isSelected = selectedCertificate?.id === cert.id;
              const isExpired = cert.status === 'expired';
              const isInvalid = cert.status !== 'valid';

              return (
                <div
                  key={cert.id}
                  className={`bg-white border rounded-xl p-5 transition-colors ${
                    isSelected ? 'border-[#686e78] ring-1 ring-[#686e78]/20' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs text-slate-500 mb-1">
                        <span>{cert.documentType}</span>
                        <span aria-hidden="true">·</span>
                        <span>{cert.modality === 'local' ? 'Cofre Local' : 'Cofre Servidor'}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            cert.status === 'valid'
                              ? 'text-emerald-700'
                              : isExpired
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {cert.status === 'valid'
                            ? 'Válido'
                            : isExpired
                              ? 'Expirado'
                              : 'Fora de vigência'}
                        </span>
                      </div>
                      <h4 className="text-base font-semibold text-slate-900 truncate">
                        {cert.holderName}
                      </h4>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {cert.cpfOrCnpj ? `CPF/CNPJ: ${cert.cpfOrCnpj} · ` : ''}
                        AC Emissora: {cert.issuerName}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isInvalid}
                        onClick={() => onSelectCertificate(cert)}
                        className={`min-h-10 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-40 ${
                          isSelected
                            ? 'bg-[#686e78] text-white'
                            : 'bg-slate-100 hover:bg-[#686e78]/12 text-slate-800 hover:text-[#494e56]'
                        }`}
                      >
                        {isSelected ? 'Selecionado para Assinar' : 'Selecionar'}
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-slate-600 tabular-nums">
                    <div>
                      <span className="text-slate-400 block">Número de Série</span>
                      <span className="font-mono text-slate-800 break-all">{cert.serialNumber.slice(0, 22)}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Início da Validade</span>
                      <span className="text-slate-800">
                        {new Date(cert.validFrom).toLocaleDateString('pt-BR')}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Fim da Validade</span>
                      <span className={isExpired ? 'text-red-700 font-semibold' : 'text-slate-800'}>
                        {new Date(cert.validTo).toLocaleDateString('pt-BR')}
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3 text-xs">
                      <button
                        type="button"
                        onClick={() => setReplaceTargetId(cert.id)}
                        className="inline-flex items-center gap-1 text-slate-600 hover:text-[#686e78] cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Substituir</span>
                      </button>
                      {cert.modality === 'centralized' && currentUser.role === 'admin' && (
                        <button
                          type="button"
                          onClick={() => {
                            if (editingPermsCertId === cert.id) {
                              setEditingPermsCertId(null);
                            } else {
                              setEditingPermsCertId(cert.id);
                              setSelectedUserIds(cert.allowedUserIds ?? []);
                            }
                          }}
                          className="inline-flex items-center gap-1 text-slate-600 hover:text-[#686e78] cursor-pointer"
                        >
                          <Users className="w-3.5 h-3.5" />
                          <span>Permissões ({cert.allowedUserIds?.length ?? 1})</span>
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRemove(cert)}
                      className="inline-flex items-center gap-1 text-xs text-red-700 hover:underline cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remover</span>
                    </button>
                  </div>

                  {editingPermsCertId === cert.id && currentUser.role === 'admin' && (
                    <div className="mt-3 pt-3 border-t border-slate-200 space-y-2.5">
                      <p className="text-xs font-semibold text-slate-800">
                        Operadores autorizados a utilizar este certificado:
                      </p>
                      <div className="space-y-1.5">
                        {users.map((u) => {
                          const checked = selectedUserIds.includes(u.id);
                          return (
                            <label key={u.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedUserIds((prev) => [...prev, u.id]);
                                  } else {
                                    setSelectedUserIds((prev) => prev.filter((id) => id !== u.id));
                                  }
                                }}
                                className="rounded border-slate-300 text-[#686e78] accent-[#686e78]"
                              />
                              <span>{u.name}</span>
                              <span className="text-slate-400">({u.email} · {u.role})</span>
                            </label>
                          );
                        })}
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingPermsCertId(null)}
                          className="px-3 py-1.5 text-xs text-slate-600 cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSavePermissions(cert.id)}
                          className="px-3 py-1.5 bg-[#686e78] hover:bg-[#565b64] text-white text-xs font-semibold rounded-lg cursor-pointer"
                        >
                          Salvar Permissões
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
