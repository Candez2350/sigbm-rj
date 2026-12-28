'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';

interface RunRow {
  id: string;
  competence_year: number;
  competence_month: number;
  total_assets_processed: number;
  total_depreciation_amount: string;
  siafe_export_batch_id: string | null;
}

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
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [closures, setClosures] = useState<ClosureRow[]>([]);
  const [year, setYear] = useState(2026);
  const [month, setMonth] = useState(12);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  async function reload() {
    const [r, c] = await Promise.all([
      apiFetch<RunRow[]>('/accounting/depreciation-runs').catch(() => []),
      apiFetch<ClosureRow[]>('/accounting/closures').catch(() => []),
    ]);
    setRuns(r);
    setClosures(c);
  }

  useEffect(() => {
    void reload();
  }, []);

  async function handleRunDepreciation() {
    setFeedback(null);
    try {
      const res = await apiFetch<{ processed: number; totalDepreciation: string; siafeBatchId: string }>(
        '/accounting/depreciation-runs',
        { method: 'POST', body: JSON.stringify({ year: Number(year), month: Number(month) }) },
      );
      setFeedback({
        type: 'ok',
        text: `Depreciação executada: ${res.processed} bem(ns), R$ ${res.totalDepreciation} (Lote SIAFE ${res.siafeBatchId}).`,
      });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  async function handleCloseMonth() {
    setFeedback(null);
    try {
      const res = await apiFetch<{ siafeRmbProtocol: string; reconciled: boolean }>(
        '/accounting/closures',
        { method: 'POST', body: JSON.stringify({ year: Number(year), month: Number(month) }) },
      );
      setFeedback({
        type: 'ok',
        text: `Mês fechado! Protocolo RMB SIAFE: ${res.siafeRmbProtocol} (Conciliado: ${res.reconciled ? 'SIM' : 'NÃO'}).`,
      });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  return (
    <AppShell
      title="Contabilidade Patrimonial e RMB"
      subtitle="Exclusivo CONTABILIDADE_SETORIAL — Depreciação (Arts. 44, 49, 83), Impairment e conciliação SIAFE-Rio"
    >
      {feedback && (
        <div
          className={`mb-4 rounded-xl border p-3 text-xs font-semibold ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="mb-6 flex flex-wrap items-end gap-3 rounded-xl border bg-white p-5 shadow-sm text-xs">
        <div>
          <label className="font-semibold text-slate-700">Ano</label>
          <input
            type="number"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="mt-1 block w-28 rounded-lg border border-slate-300 px-3 py-2"
          />
        </div>
        <div>
          <label className="font-semibold text-slate-700">Mês</label>
          <input
            type="number"
            min={1}
            max={12}
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            className="mt-1 block w-24 rounded-lg border border-slate-300 px-3 py-2"
          />
        </div>
        <button
          type="button"
          onClick={handleRunDepreciation}
          className="rounded-lg bg-erj-navy px-4 py-2 font-semibold text-white hover:bg-erj-blue"
        >
          Executar Depreciação Mensal
        </button>
        <button
          type="button"
          onClick={handleCloseMonth}
          className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800"
        >
          Fechar Mês e Gerar RMB SIAFE
        </button>
      </div>

      <div className="mb-6 rounded-xl border bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold text-erj-navy">Execuções de Depreciação ({runs.length})</h2>
        <div className="space-y-2 text-xs">
          {runs.length === 0 ? (
            <p className="text-slate-500">Nenhuma execução registrada.</p>
          ) : (
            runs.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between rounded-lg bg-slate-50 p-3">
                <span>
                  <strong className="text-erj-navy">
                    {r.competence_year}/{String(r.competence_month).padStart(2, '0')}
                  </strong>{' '}
                  · {r.total_assets_processed} ativo(s) · SIAFE: <span className="font-mono">{r.siafe_export_batch_id ?? '—'}</span>
                </span>
                <span className="font-semibold">R$ {r.total_depreciation_amount}</span>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-xl border bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold text-erj-navy">Fechamentos Mensais ({closures.length})</h2>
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
