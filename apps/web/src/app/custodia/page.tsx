'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';

interface MovementRow {
  id: string;
  movement_type: string;
  status: string;
  sei_process_number: string | null;
  verification_code: string | null;
}

export default function CustodiaPage() {
  const [movements, setMovements] = useState<MovementRow[]>([]);
  useEffect(() => {
    apiFetch<MovementRow[]>('/movements').then(setMovements).catch(() => {});
  }, []);

  return (
    <AppShell
      title="Custódia, Movimentação e Termo de Cautela"
      subtitle="Dupla custódia (Art. 53), trava de vínculo precário (Art. 15) e Certidão de Nada Consta (Arts. 10-12)"
    >
      <div className="rounded-xl border bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold text-erj-navy">
          Guias de Movimentação ({movements.length})
        </h2>
        <div className="space-y-2 text-xs">
          {movements.length === 0 ? (
            <p className="text-slate-500">Nenhuma guia registrada ou perfil não autenticado.</p>
          ) : (
            movements.map((m) => (
              <div key={m.id} className="flex items-center justify-between rounded-lg bg-slate-50 p-3">
                <div>
                  <span className="font-semibold text-erj-navy">{m.movement_type}</span> · SEI:{' '}
                  {m.sei_process_number ?? '—'}
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-slate-600">{m.verification_code ?? ''}</span>
                  <span className="rounded-full bg-blue-100 px-2.5 py-0.5 font-semibold text-erj-navy">
                    {m.status}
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
