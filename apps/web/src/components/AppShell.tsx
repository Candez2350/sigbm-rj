'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  PackagePlus,
  ArrowLeftRight,
  ClipboardCheck,
  Calculator,
  Trash2,
  Store,
  ShieldCheck,
  KeyRound,
  LogOut,
  CheckCircle2,
} from 'lucide-react';
import {
  DEMO_PROFILES,
  activateStepUp,
  getStepUpUntil,
  getStoredUser,
  loginDemoProfile,
  logoutDemo,
  type SessionUser,
} from '@/lib/api';

const NAV = [
  { href: '/dashboard', label: 'Painel Executivo', icon: LayoutDashboard },
  { href: '/ingresso', label: 'Ingresso & Triagem', icon: PackagePlus },
  { href: '/custodia', label: 'Custódia & Cautela', icon: ArrowLeftRight },
  { href: '/inventario', label: 'Inventário (PWA)', icon: ClipboardCheck },
  { href: '/contabilidade', label: 'Contabilidade & RMB', icon: Calculator },
  { href: '/desfazimento', label: 'Desfazimento', icon: Trash2 },
  { href: '/vitrine-sislog', label: 'Vitrine Sislog', icon: Store },
  { href: '/auditoria', label: 'Auditoria CGE/TCE', icon: ShieldCheck },
];

export function AppShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [stepUpActive, setStepUpActive] = useState(false);
  const [authMsg, setAuthMsg] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setUser(getStoredUser());
    setStepUpActive(getStepUpUntil() > Date.now());
    setHydrated(true);
  }, []);

  async function handleSwitch(email: string) {
    setAuthMsg('Autenticando via OIDC + TOTP MFA mock (000000)...');
    try {
      const res = await loginDemoProfile(email);
      setUser(res.user);
      setStepUpActive(false);
      setAuthMsg(`Conectado como ${res.user.fullName} (${res.user.activeRole})`);
      window.location.reload();
    } catch (err) {
      setAuthMsg(`Erro: ${String(err)}`);
    }
  }

  async function handleStepUp() {
    setAuthMsg('Executando reautenticação Step-Up MFA...');
    try {
      const res = await activateStepUp('Testes de usabilidade (ato crítico)');
      setStepUpActive(Date.parse(res.stepUpUntil) > Date.now());
      setAuthMsg('Step-Up MFA ativado por 5 minutos para atos críticos.');
    } catch (err) {
      setAuthMsg(`Erro Step-Up: ${String(err)}`);
    }
  }

  function handleLogout() {
    logoutDemo();
    setUser(null);
    setStepUpActive(false);
    setAuthMsg('Sessão encerrada.');
    window.location.reload();
  }

  return (
    <div className="flex min-h-screen bg-slate-100">
      <aside className="hidden w-64 shrink-0 flex-col bg-erj-navy text-white md:flex">
        <div className="border-b border-white/15 px-5 py-5">
          <p className="text-[10px] font-semibold uppercase tracking-widest text-amber-300">
            Estado do Rio de Janeiro
          </p>
          <p className="mt-1 text-lg font-bold">SIGBM-RJ</p>
          <p className="text-[11px] text-blue-200">Decreto nº 49.289/2024</p>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
                  active ? 'bg-white text-erj-navy' : 'text-blue-100 hover:bg-white/10'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-white/15 p-4 text-[11px] text-blue-200">
          PostgreSQL RLS · SoD · Audit SHA-256
        </div>
      </aside>

      <div className="flex flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-4">
          <div>
            <h1 className="text-xl font-bold text-erj-navy">{title}</h1>
            {subtitle && <p className="text-xs text-slate-600">{subtitle}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {user && (
              <>
                <span className="rounded-full bg-erj-sky px-3 py-1 text-xs font-semibold text-erj-navy">
                  {user.fullName} · {user.activeRole} ({user.accessScope})
                </span>
                {stepUpActive ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Step-Up Ativo
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={handleStepUp}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                  >
                    <KeyRound className="h-3.5 w-3.5" /> Ativar Step-Up MFA
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Sair"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </>
            )}
            <select
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) handleSwitch(e.target.value);
              }}
              aria-label="Selecionar perfil"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="">Trocar perfil (OIDC/MFA)...</option>
              {DEMO_PROFILES.map((p) => (
                <option key={p.email} value={p.email}>
                  {p.label} ({p.role})
                </option>
              ))}
            </select>
          </div>
        </header>
        {authMsg && (
          <div className="border-b border-amber-200 bg-amber-50 px-6 py-1.5 text-xs text-amber-900">
            {authMsg}
          </div>
        )}
        <main className="flex-1 p-6">
          {hydrated && !user && (
            <section className="mb-6 rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-erj-navy">
                Acesso Rápido para Testes de Usabilidade (OIDC + TOTP MFA Mock: código 000000)
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Cada perfil aplica isolamento físico no banco via <strong>PostgreSQL RLS</strong> e
                regras bloqueantes de <strong>Segregação de Funções (SoD)</strong> no backend.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {DEMO_PROFILES.map((p) => (
                  <button
                    key={p.email}
                    type="button"
                    onClick={() => handleSwitch(p.email)}
                    className="rounded-lg border border-erj-navy/20 bg-erj-sky px-3 py-1.5 text-xs font-semibold text-erj-navy hover:bg-erj-navy hover:text-white transition"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </section>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
