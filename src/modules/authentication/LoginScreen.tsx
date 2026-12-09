import React, { useEffect, useState } from 'react';
import { Lock, ShieldCheck, KeyRound, AlertCircle } from 'lucide-react';
import type { UserAccount } from '../../types/domain';
import {
  claimInitialAdmin,
  fetchBootstrapStatus,
  loginAccount,
} from './apiClient';

interface LoginScreenProps {
  onAuthenticated: (user: UserAccount) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onAuthenticated }) => {
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [needsAdminClaim, setNeedsAdminClaim] = useState(false);
  const [envBootstrapConfigured, setEnvBootstrapConfigured] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchBootstrapStatus()
      .then((res) => {
        if (!active) return;
        setNeedsAdminClaim(res.needsAdminClaim);
        setEnvBootstrapConfigured(res.envBootstrapConfigured);
      })
      .catch(() => {
        if (!active) return;
        setError('Não foi possível conectar ao servidor de autenticação.');
      })
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (needsAdminClaim) {
      if (password.length < 8) {
        setError('A senha do administrador deve ter pelo menos 8 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setError('As senhas digitadas não coincidem.');
        return;
      }
      setSubmitting(true);
      try {
        const res = await claimInitialAdmin({ name, email, password });
        onAuthenticated(res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Falha ao configurar administrador.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      const res = await loginAccount({ email, password });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na autenticação.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center px-4 py-10">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-lg bg-[#686e78] text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Assinaê
            </h1>
            <p className="text-xs text-slate-500">
              Assinatura Digital PAdES · ICP-Brasil
            </p>
          </div>
        </div>

        {loadingStatus ? (
          <div className="py-12 text-center text-sm text-slate-500">
            Verificando estado do cofre de acesso...
          </div>
        ) : (
          <>
            <div className="mb-6">
              <h2 className="text-lg font-semibold text-slate-900">
                {needsAdminClaim ? 'Configuração Inicial do Administrador' : 'Acesso ao Sistema'}
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                {needsAdminClaim
                  ? 'Crie a conta administrativa inicial para gerenciar certificados A1, operadores e trilhas de auditoria.'
                  : 'Entre com suas credenciais individuais de operador para assinar e auditar documentos PDF.'}
              </p>
            </div>

            {envBootstrapConfigured && (
              <div className="mb-5 p-3 rounded-lg bg-[#686e78]/10 border border-[#686e78]/30 text-xs text-slate-800">
                Modo de inicialização por variável de ambiente ativo. Utilize a senha configurada em{' '}
                <code className="font-mono">ADMIN_BOOTSTRAP_PASSWORD</code> com seu e-mail administrativo.
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {needsAdminClaim && (
                <div>
                  <label htmlFor="admin-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Nome completo
                  </label>
                  <input
                    id="admin-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex.: Maria Oliveira"
                    className="w-full min-h-11 px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#686e78] focus:border-[#686e78]"
                  />
                </div>
              )}

              <div>
                <label htmlFor="login-email" className="block text-sm font-medium text-slate-700 mb-1.5">
                  E-mail corporativo
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="operador@empresa.com.br"
                  className="w-full min-h-11 px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#686e78] focus:border-[#686e78]"
                />
              </div>

              <div>
                <label htmlFor="login-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Senha
                </label>
                <div className="relative">
                  <input
                    id="login-password"
                    type="password"
                    required
                    autoComplete={needsAdminClaim ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={needsAdminClaim ? 'Mínimo de 8 caracteres' : 'Digite sua senha'}
                    className="w-full min-h-11 px-3.5 py-2.5 pr-10 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#686e78] focus:border-[#686e78]"
                  />
                  <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 top-3.5 pointer-events-none" />
                </div>
              </div>

              {needsAdminClaim && (
                <div>
                  <label htmlFor="confirm-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Confirmar senha
                  </label>
                  <input
                    id="confirm-password"
                    type="password"
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repita a senha"
                    className="w-full min-h-11 px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#686e78] focus:border-[#686e78]"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-11 px-4 py-2.5 bg-[#686e78] hover:bg-[#565b64] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                <span>
                  {submitting
                    ? 'Autenticando...'
                    : needsAdminClaim
                      ? 'Criar Administrador e Entrar'
                      : 'Entrar no Sistema'}
                </span>
              </button>
            </form>
          </>
        )}
      </div>

      <p className="mt-6 text-xs text-slate-500 text-center max-w-md">
        Assinaturas criptográficas executadas no padrão PAdES ICP-Brasil A1 com controle individual de operador e registro SHA-256.
      </p>
    </div>
  );
};
