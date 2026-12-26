'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';

interface DisposalRow {
  id: string;
  destination: string;
  inservible_subtype: string | null;
  status: string;
  requires_governor: boolean;
  sei_process_number: string | null;
}

export default function DesfazimentoPage() {
  const [rows, setRows] = useState<DisposalRow[]>([]);
  useEffect(() => {
    apiFetch<DisposalRow[]>('/disposals').then(setRows).catch(() => {});
  }, []);

  return (
    <AppShell
      title="Desfazimento (Maker-Checker 4 Assinaturas)"
      subtitle="Regra dos 50% (Art. 21), alçada Governador (Arts. 73 §2º/81 §1º), conta transitória 12m (Art. 83) e CNORP (Art. 76)"
    >
      <div className="rounded-xl border bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold text-erj-navy">
          Processos de Desfazimento ({rows.length})
        </h2>
        <div className="space-y-2 text-xs">
          {rows.length === 0 ? (
            <p className="text-slate-500">Nenhum processo de desfazimento listado.</p>
          ) : (
            rows.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3">
                <div>
                  <span className="font-semibold text-erj-navy">{d.destination}</span> ·{' '}
                  {d.inservible_subtype ?? 'Pendente laudo'} · SEI: {d.sei_process_number ?? '—'}
                </div>
                <div className="flex items-center gap-2">
                  {d.requires_governor && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">
                      Alçada Governador
                    </span>
                  )}
                  <span className="rounded-full bg-blue-100 px-2.5 py-0.5 font-semibold text-erj-navy">
                    {d.status}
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
