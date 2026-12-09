import React, { useEffect, useState } from 'react';
import {
  Plus,
  Search,
  Trash2,
  UserPlus,
  CheckCircle2,
  AlertCircle,
  HardDrive,
} from 'lucide-react';
import type {
  AuditLogEntry,
  SignatureTemplate,
  UserAccount,
  UserRole,
} from '../../types/domain';
import {
  createTemplate,
  createUserAccount,
  deleteTemplate,
  fetchAuditLogs,
  fetchSettings,
  fetchUsers,
  triggerGlobalTempCleanup,
  updateSettings,
  updateTemplate,
  updateUserAccount,
} from '../authentication/apiClient';
import { DEFAULT_PLACEMENT } from '../signature_templates/defaultTemplates';

interface AuditHistoryViewProps {
  refreshTrigger: number;
}

export const AuditHistoryView: React.FC<AuditHistoryViewProps> = ({ refreshTrigger }) => {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetchAuditLogs()
      .then(setLogs)
      .catch(() => setLogs([]))
      .finally(() => setLoading(false));
  }, [refreshTrigger]);

  const filtered = logs.filter((entry) => {
    if (actionFilter !== 'all' && entry.action !== actionFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      entry.operatorName.toLowerCase().includes(q) ||
      entry.operatorEmail.toLowerCase().includes(q) ||
      (entry.certificateHolder ?? '').toLowerCase().includes(q) ||
      (entry.documentName ?? '').toLowerCase().includes(q) ||
      (entry.sha256Original ?? '').toLowerCase().includes(q) ||
      (entry.sha256Signed ?? '').toLowerCase().includes(q) ||
      entry.details.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-slate-900">
          Histórico de Assinaturas e Auditoria
        </h2>
        <p className="text-sm text-slate-600 mt-1">
          Registro cronológico imutável de operadores, titulares de certificado, documentos e hashes SHA-256 originais e assinados.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar por operador, titular, documento ou hash SHA-256..."
            className="w-full min-h-11 pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          />
        </div>
        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="min-h-11 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-700"
        >
          <option value="all">Todos os eventos</option>
          <option value="document_signed">Assinaturas concluídas</option>
          <option value="sign_failed">Falhas de assinatura</option>
          <option value="certificate_imported">Importação de certificados</option>
          <option value="login">Autenticações</option>
          <option value="login_failed">Tentativas recusadas</option>
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Carregando registros de auditoria...</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">Nenhum evento encontrado para os filtros atuais.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Data / Horário</th>
                  <th className="py-3 px-4">Operador</th>
                  <th className="py-3 px-4">Titular do Certificado</th>
                  <th className="py-3 px-4">Documento / Detalhes</th>
                  <th className="py-3 px-4">Hashes SHA-256</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {filtered.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70 align-top">
                    <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleString('pt-BR')}
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {log.modality ? `Mod. ${log.modality === 'local' ? 'A (Local)' : 'B (Central)'}` : 'Sistema'}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{log.operatorName}</div>
                      <div className="text-slate-500">{log.operatorEmail}</div>
                    </td>
                    <td className="py-3 px-4">
                      {log.certificateHolder ? (
                        <>
                          <div className="font-medium text-slate-900">{log.certificateHolder}</div>
                          {log.certificateCpfCnpj && (
                            <div className="text-slate-500 tabular-nums">{log.certificateCpfCnpj}</div>
                          )}
                        </>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 max-w-xs">
                      {log.documentName && (
                        <div className="font-medium text-slate-900 truncate" title={log.documentName}>
                          {log.documentName}
                        </div>
                      )}
                      <div
                        className={`mt-0.5 ${
                          log.status === 'error'
                            ? 'text-red-700'
                            : log.status === 'warning'
                              ? 'text-amber-700'
                              : 'text-slate-600'
                        }`}
                      >
                        {log.details}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-500 tabular-nums">
                      {log.sha256Original && (
                        <div>Orig: {log.sha256Original.slice(0, 14)}…</div>
                      )}
                      {log.sha256Signed && (
                        <div className="text-emerald-700">Assin: {log.sha256Signed.slice(0, 14)}…</div>
                      )}
                      {!log.sha256Original && !log.sha256Signed && '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

interface SettingsViewProps {
  currentUser: UserAccount;
  templates: SignatureTemplate[];
  onRefreshTemplates: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentUser,
  templates,
  onRefreshTemplates,
}) => {
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('operator');

  const [tplName, setTplName] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [tplPageMode, setTplPageMode] = useState<'first' | 'last' | 'specific'>('last');
  const [tplX, setTplX] = useState(54);
  const [tplY, setTplY] = useState(78);
  const [tplW, setTplW] = useState(38);
  const [tplH, setTplH] = useState(11);
  const [tplInvisible, setTplInvisible] = useState(false);
  const [editingTplId, setEditingTplId] = useState<string | null>(null);

  const [retentionHours, setRetentionHours] = useState(24);
  const [maxBatchFiles, setMaxBatchFiles] = useState(50);
  const [maxFileSizeMb, setMaxFileSizeMb] = useState(50);
  const [requireReauth, setRequireReauth] = useState(false);
  const [tempDirCount, setTempDirCount] = useState(0);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    fetchSettings()
      .then((res) => {
        setRetentionHours(res.settings.tempRetentionHours);
        setMaxBatchFiles(res.settings.maxBatchFiles);
        setMaxFileSizeMb(res.settings.maxFileSizeMb);
        setRequireReauth(res.settings.requireReauthForCentralizedSign);
        setTempDirCount(res.tempDirCount);
      })
      .catch(() => {});

    if (currentUser.role === 'admin') {
      fetchUsers().then(setUsers).catch(() => {});
    }
  }, [currentUser.role]);

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const payload = {
      name: tplName,
      description: tplDesc,
      placement: {
        ...DEFAULT_PLACEMENT,
        pageMode: tplPageMode,
        xNorm: Math.min(0.9, Math.max(0, tplX / 100)),
        yNorm: Math.min(0.9, Math.max(0, tplY / 100)),
        widthNorm: Math.min(0.9, Math.max(0.1, tplW / 100)),
        heightNorm: Math.min(0.5, Math.max(0.05, tplH / 100)),
        invisible: tplInvisible,
      },
    };
    try {
      if (editingTplId) {
        await updateTemplate(editingTplId, payload);
        setFeedback({ type: 'ok', text: 'Modelo de assinatura atualizado.' });
      } else {
        await createTemplate(payload);
        setFeedback({ type: 'ok', text: 'Novo modelo de assinatura criado.' });
      }
      setTplName('');
      setTplDesc('');
      setEditingTplId(null);
      await onRefreshTemplates();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erro ao salvar modelo.' });
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await createUserAccount({
        name: newName,
        email: newEmail,
        password: newPassword,
        role: newRole,
      });
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      setUsers(await fetchUsers());
      setFeedback({ type: 'ok', text: 'Usuário operador criado com sucesso.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erro ao criar usuário.' });
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await updateSettings({
        tempRetentionHours: retentionHours,
        maxBatchFiles,
        maxFileSizeMb,
        requireReauthForCentralizedSign: requireReauth,
      });
      setFeedback({ type: 'ok', text: 'Políticas de segurança e retenção atualizadas.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erro ao salvar políticas.' });
    }
  };

  const handleGlobalCleanup = async () => {
    setFeedback(null);
    try {
      const res = await triggerGlobalTempCleanup();
      setTempDirCount(0);
      setFeedback({ type: 'ok', text: `${res.removed} arquivo(s) temporário(s) removido(s) do servidor.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Falha na limpeza.' });
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-xl font-semibold text-slate-900">
          Configurações, Modelos e Controle de Acesso
        </h2>
        <p className="text-sm text-slate-600 mt-1">
          Gerencie modelos de posicionamento relativo, contas de operadores e políticas de segurança de arquivos temporários.
        </p>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-600" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Signature Templates Management */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Modelos de Assinatura (Coordenadas Relativas)</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Armazena posições proporcionais (%) para adaptação automática em páginas A4, Carta ou Ofício.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {templates.map((tpl) => (
            <div key={tpl.id} className="p-4 rounded-lg border border-slate-200 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900">{tpl.name}</div>
                <div className="text-xs text-slate-500 mt-0.5">{tpl.description}</div>
                <div className="text-[11px] font-mono text-slate-500 mt-2 tabular-nums">
                  Página: {tpl.placement.pageMode} · X {(tpl.placement.xNorm * 100).toFixed(0)}% · Y{' '}
                  {(tpl.placement.yNorm * 100).toFixed(0)}% ·{' '}
                  {tpl.placement.invisible ? 'Invisível' : 'Visível'}
                </div>
              </div>
              {currentUser.role !== 'auditor' && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTplId(tpl.id);
                      setTplName(tpl.name);
                      setTplDesc(tpl.description);
                      setTplPageMode(tpl.placement.pageMode);
                      setTplX(Math.round(tpl.placement.xNorm * 100));
                      setTplY(Math.round(tpl.placement.yNorm * 100));
                      setTplW(Math.round(tpl.placement.widthNorm * 100));
                      setTplH(Math.round(tpl.placement.heightNorm * 100));
                      setTplInvisible(tpl.placement.invisible);
                    }}
                    className="px-2.5 py-1 text-xs border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteTemplate(tpl.id).then(onRefreshTemplates)}
                    aria-label="Excluir modelo"
                    className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {currentUser.role !== 'auditor' && (
          <form onSubmit={handleSaveTemplate} className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Nome do modelo</label>
              <input
                type="text"
                required
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                placeholder="Ex.: Rodapé Contrato"
                className="w-full min-h-10 px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Página</label>
              <select
                value={tplPageMode}
                onChange={(e) => setTplPageMode(e.target.value as 'first' | 'last' | 'specific')}
                className="w-full min-h-10 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="last">Última</option>
                <option value="first">Primeira</option>
                <option value="specific">Página 1</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">X (%) / Y (%)</label>
              <div className="flex gap-1">
                <input
                  type="number"
                  min={0}
                  max={90}
                  value={tplX}
                  onChange={(e) => setTplX(Number(e.target.value))}
                  className="w-1/2 min-h-10 px-2 py-1.5 text-xs border border-slate-300 rounded-lg font-mono"
                />
                <input
                  type="number"
                  min={0}
                  max={90}
                  value={tplY}
                  onChange={(e) => setTplY(Number(e.target.value))}
                  className="w-1/2 min-h-10 px-2 py-1.5 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs text-slate-700 min-h-10 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tplInvisible}
                  onChange={(e) => setTplInvisible(e.target.checked)}
                />
                <span>Invisível</span>
              </label>
            </div>
            <div>
              <button
                type="submit"
                className="w-full min-h-10 px-3 py-2 bg-[#686e78] hover:bg-[#565b64] text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{editingTplId ? 'Atualizar' : 'Adicionar'}</span>
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Admin Users & Policies */}
      {currentUser.role === 'admin' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Operadores e Perfis de Acesso</h3>
            <div className="divide-y divide-slate-100 text-xs">
              {users.map((u) => (
                <div key={u.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900">{u.name}</div>
                    <div className="text-slate-500">
                      {u.email} · Perfil: <span className="font-medium">{u.role}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={u.id === currentUser.id}
                    onClick={() =>
                      void updateUserAccount(u.id, { active: !u.active }).then(() =>
                        fetchUsers().then(setUsers)
                      )
                    }
                    className={`px-2.5 py-1 rounded border text-xs cursor-pointer disabled:opacity-40 ${
                      u.active
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-slate-100 text-slate-600'
                    }`}
                  >
                    {u.active ? 'Ativo' : 'Desativado'}
                  </button>
                </div>
              ))}
            </div>

            <form onSubmit={handleCreateUser} className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                placeholder="Nome do operador"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="min-h-10 px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <input
                type="email"
                required
                placeholder="E-mail"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="min-h-10 px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder="Senha inicial (mín. 8)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="min-h-10 px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <div className="flex gap-2">
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="flex-1 min-h-10 px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="operator">Operador</option>
                  <option value="auditor">Auditor</option>
                  <option value="admin">Administrador</option>
                </select>
                <button
                  type="submit"
                  className="min-h-10 px-3.5 py-2 bg-[#686e78] hover:bg-[#565b64] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Criar</span>
                </button>
              </div>
            </form>
          </section>

          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Políticas de Segurança e Retenção</h3>
            <form onSubmit={handleSavePolicy} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Retenção de arquivos temporários (horas)
                </label>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={retentionHours}
                  onChange={(e) => setRetentionHours(Number(e.target.value))}
                  className="w-full min-h-10 px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Máx. arquivos/lote</label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={maxBatchFiles}
                    onChange={(e) => setMaxBatchFiles(Number(e.target.value))}
                    className="w-full min-h-10 px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Máx. tamanho (MB)</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={maxFileSizeMb}
                    onChange={(e) => setMaxFileSizeMb(Number(e.target.value))}
                    className="w-full min-h-10 px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={requireReauth}
                  onChange={(e) => setRequireReauth(e.target.checked)}
                  className="rounded border-slate-300 text-[#686e78] accent-[#686e78]"
                />
                <span>Exigir senha do operador na autorização de lote centralizado</span>
              </label>
              <button
                type="submit"
                className="w-full min-h-10 px-4 py-2 bg-[#686e78] hover:bg-[#565b64] text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Salvar Políticas
              </button>
            </form>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 text-slate-600">
                <HardDrive className="w-4 h-4 text-slate-400" />
                <span>Arquivos temporários ativos: {tempDirCount}</span>
              </div>
              <button
                type="button"
                onClick={() => void handleGlobalCleanup()}
                className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
              >
                Limpar agora
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
