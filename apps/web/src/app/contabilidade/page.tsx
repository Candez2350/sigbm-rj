'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';

interface ClosureRow {
  id: string;
  competence_year: number;
  competence_month: number;
  physical_net_total: string;
  siafe_net_total: string;
  reconciled: boolean;
  siafe_rmb_protocol: string;
}

export default function ContabilidadePage() {
  const [closures, setClosures] = useState<ClosureRow[]>([]);
  useEffect(() => {
    apiFetch<ClosureRow[]>('/accounting/closures').then(setClosures).catch(() => {});
  }, []);

  return (
    <AppShell
      title="Contabilidade Patrimonial e RMB"
      subtitle="Exclusivo CONTABILIDADE_SETORIAL — Depreciação (Arts. 44, 49, 83), Impairment e conciliação SIAFE-Rio"
    >
      <div className="rounded-xl border bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold text-erj-navy">
          Fechamentos Mensais ({closures.length})
        </h2>
        <div className="space-y-2 text-xs">
          {closures.length === 0 ? (
            <p className="text-slate-500">Nenhum fechamento mensal registrado ainda.</p>
          ) : (
            closures.map((c) => (
              <div key={c.id} className="flex items-center justify-between rounded-lg bg-slate-50 p-3">
                <div>
                  <span className="font-semibold text-erj-navy">
                    {c.competence_year}/{String(c.competence_month).padStart(2, '0')}
                  </span>{' '}
                  · Protocolo SIAFE: <span className="font-mono">{c.siafe_rmb_protocol}</span>
                </div>
                <div>
                  Líquido: <strong>R$ {c.physical_net_total}</strong> ·{' '}
                  <span className={c.reconciled ? 'text-emerald-700 font-semibold' : 'text-red-700'}>
                    {c.reconciled ? 'Conciliado' : 'Divergente'}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </AppShell>
  );
}
