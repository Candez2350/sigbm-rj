'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';

interface SummaryResponse {
  scope: string;
  role: string;
  assets: {
    total_assets: number;
    total_gross: string;
    total_net: string;
    in_use: number;
    in_disposal: number;
    written_off: number;
  };
  slaAlerts: Array<{ alert_level: string; cnt: number }>;
  activeShowcaseListings: number;
  governorQueueCount: number;
  auditEntriesCount: number;
}

export default function DashboardPage() {
  const [data, setData] = useState<SummaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<SummaryResponse>('/dashboard/summary')
      .then(setData)
      .catch((e) => setError(String(e)));
  }, []);

  return (
    <AppShell
      title="Painel Executivo"
      subtitle="Visão por UG/Secretaria e consolidada Sislog com alertas SLA em dias corridos (Art. 97)"
    >
      {error && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          Selecione um perfil no menu superior (OIDC/MFA) para carregar os dados isolados via PostgreSQL RLS.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-4">
        <div className="rounded-xl border bg-white p-5 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Total de Bens</p>
          <p className="mt-1 text-2xl font-bold text-erj-navy">{data?.assets.total_assets ?? '—'}</p>
        </div>
        <div className="rounded-xl border bg-white p-5 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Valor Líquido Contábil</p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">
            R$ {data?.assets.total_net ?? '0.00'}
          </p>
        </div>
        <div className="rounded-xl border bg-white p-5 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Vitrine Sislog Ativa</p>
          <p className="mt-1 text-2xl font-bold text-erj-blue">
            {data?.activeShowcaseListings ?? 0}
          </p>
        </div>
        <div className="rounded-xl border bg-white p-5 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Registros de Auditoria</p>
          <p className="mt-1 text-2xl font-bold text-slate-800">{data?.auditEntriesCount ?? 0}</p>
        </div>
      </div>

      <div className="mt-6 grid gap-4 md:grid-cols-2">
        <section className="rounded-xl border bg-white p-5 shadow-sm">
          <h2 className="text-sm font-bold text-erj-navy">Alertas de Prazos Legais (Art. 97)</h2>
          <div className="mt-3 space-y-2 text-xs">
            {(data?.slaAlerts ?? []).length === 0 ? (
              <p className="text-slate-500">Nenhum alerta crítico no momento.</p>
            ) : (
              data?.slaAlerts.map((a) => (
                <div key={a.alert_level} className="flex justify-between rounded-lg bg-slate-50 px-3 py-2">
                  <span className="font-semibold">{a.alert_level}</span>
                  <span>{a.cnt} pendência(s)</span>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-xl border bg-white p-5 shadow-sm">
          <h2 className="text-sm font-bold text-erj-navy">Situação do Acervo</h2>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-lg bg-blue-50 p-3">
              <p className="font-bold text-erj-navy">{data?.assets.in_use ?? 0}</p>
              <p className="text-slate-600">Em uso</p>
            </div>
            <div className="rounded-lg bg-amber-50 p-3">
              <p className="font-bold text-amber-800">{data?.assets.in_disposal ?? 0}</p>
              <p className="text-slate-600">Desfazimento</p>
            </div>
            <div className="rounded-lg bg-slate-100 p-3">
              <p className="font-bold text-slate-700">{data?.assets.written_off ?? 0}</p>
              <p className="text-slate-600">Baixados</p>
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-600">
            Fila exclusiva do Governador: <strong>{data?.governorQueueCount ?? 0}</strong> processo(s).
          </p>
        </section>
      </div>
    </AppShell>
  );
}
