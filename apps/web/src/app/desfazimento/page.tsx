'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';

const DESTINATIONS = [
  'VENDA_LEILAO',
  'DOACAO_INTERNA_ORGAO_VINCULACAO',
  'DOACAO_OUTRO_PODER_ENTE',
  'DOACAO_BEM_CULTURAL',
  'DOACAO_EXTERNA_SOCIAL',
  'PERMUTA',
  'DESCARTE_SUCATA',
  'INUTILIZACAO',
] as const;

interface AssetRow {
  id: string;
  patrimonial_number: string;
  description: string;
  status: string;
}

interface CommissionRow {
  id: string;
  name: string;
}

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
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [commissions, setCommissions] = useState<CommissionRow[]>([]);
  const [assetId, setAssetId] = useState('');
  const [destination, setDestination] = useState<string>('VENDA_LEILAO');
  const [isEmergency, setIsEmergency] = useState(false);
  const [marketVal, setMarketVal] = useState('4000.00');
  const [recoveryQuote, setRecoveryQuote] = useState('1500.00');
  const [laudoCommId, setLaudoCommId] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  async function reload() {
    const [d, a, c] = await Promise.all([
      apiFetch<DisposalRow[]>('/disposals').catch(() => []),
      apiFetch<AssetRow[]>('/assets').catch(() => []),
      apiFetch<CommissionRow[]>('/commissions').catch(() => []),
    ]);
    setRows(d);
    setAssets(a);
    setCommissions(c);
    if (!assetId && a[0]) setAssetId(a[0].id);
    if (!laudoCommId && c[0]) setLaudoCommId(c[0].id);
  }

  useEffect(() => {
    void reload();
  }, []);

  async function handleInitiate(ev: React.FormEvent) {
    ev.preventDefault();
    setFeedback(null);
    try {
      const res = await apiFetch<{ seiProcessNumber: string; requiresGovernor: boolean }>('/disposals', {
        method: 'POST',
        body: JSON.stringify({
          assetId,
          destination,
          isEmergencyArt87: isEmergency,
          recipientIsPublicEntity: destination === 'PERMUTA',
        }),
      });
      setFeedback({
        type: 'ok',
        text: `Desfazimento instaurado (${res.seiProcessNumber})${res.requiresGovernor ? ' — Roteamento compulsório ao Governador!' : ''}`,
      });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  async function runAction(path: string, body?: unknown, okLabel = 'Operação concluída!') {
    setFeedback(null);
    try {
      await apiFetch(path, {
        method: 'POST',
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      setFeedback({ type: 'ok', text: okLabel });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  return (
    <AppShell
      title="Desfazimento (Maker-Checker 4 Assinaturas)"
      subtitle="Regra dos 50% (Art. 21), alçada Governador (Arts. 73 §2º/81 §1º), conta transitória 12m (Art. 83) e CNORP (Art. 76)"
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

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <form onSubmit={handleInitiate} className="rounded-xl border bg-white p-5 shadow-sm space-y-3 text-xs">
          <h2 className="text-sm font-bold text-erj-navy">1. Instaurar Processo (Gestor — Art. 78)</h2>
          <select
            required
            value={assetId}
            onChange={(e) => setAssetId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
          >
            {assets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.patrimonial_number} — {a.description} ({a.status})
              </option>
            ))}
          </select>
          <select
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
          >
            {DESTINATIONS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-slate-700">
            <input type="checkbox" checked={isEmergency} onChange={(e) => setIsEmergency(e.target.checked)} />
            Baixa Emergencial por risco grave (Art. 87)
          </label>
          <button type="submit" className="rounded-lg bg-erj-navy px-4 py-2 font-semibold text-white hover:bg-erj-blue">
            Instaurar Desfazimento
          </button>
        </form>

        <div className="rounded-xl border bg-white p-5 shadow-sm space-y-3 text-xs">
          <h2 className="text-sm font-bold text-erj-navy">Parâmetros do Laudo (Regra 50% — Art. 21) & Timer 12m</h2>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="font-semibold text-slate-700">Comissão</label>
              <select
                value={laudoCommId}
                onChange={(e) => setLaudoCommId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5"
              >
                {commissions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-semibold text-slate-700">Valor Mercado</label>
              <input
                value={marketVal}
                onChange={(e) => setMarketVal(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Orç. Recuperação</label>
              <input
                value={recoveryQuote}
                onChange={(e) => setRecoveryQuote(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5"
              />
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              runAction('/disposals/run-12m-reversal', undefined, 'Verificação de 12 meses executada (Art. 83 §2º).')
            }
            className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 font-semibold text-amber-900 hover:bg-amber-100"
          >
            Executar Verificação de Reversão 12 Meses (Art. 83 §2º)
          </button>
        </div>
      </div>

      <div className="rounded-xl border bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold text-erj-navy">
          Processos de Desfazimento ({rows.length})
        </h2>
        <div className="space-y-3 text-xs">
          {rows.length === 0 ? (
            <p className="text-slate-500">Nenhum processo de desfazimento listado.</p>
          ) : (
            rows.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3">
                <div>
                  <span className="font-semibold text-erj-navy">{d.destination}</span> ·{' '}
                  {d.inservible_subtype ?? 'Pendente laudo'} · SEI: {d.sei_process_number ?? '—'}
                  {d.requires_governor && (
                    <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">
                      Alçada Governador
                    </span>
                  )}
                  <span className="ml-2 rounded-full bg-blue-100 px-2.5 py-0.5 font-semibold text-erj-navy">
                    {d.status}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {d.status === 'INSTAURADO' && (
                    <button
                      type="button"
                      onClick={() =>
                        runAction(
                          `/disposals/${d.id}/laudo`,
                          { commissionId: laudoCommId, estimatedMarketValue: marketVal, recoveryQuote },
                          'Laudo emitido pela Comissão (Regra 50%).',
                        )
                      }
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold hover:bg-slate-100"
                    >
                      Emitir Laudo
                    </button>
                  )}
                  {(d.status === 'LAUDADO' || d.status === 'AGUARDANDO_AUTORIZACAO_GOVERNADOR') && (
                    <button
                      type="button"
                      onClick={() =>
                        runAction(`/disposals/${d.id}/authorize`, undefined, 'Desfazimento autorizado (Step-Up).')
                      }
                      className="rounded border border-amber-500 bg-amber-50 px-2.5 py-1 font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      Autorizar (Step-Up)
                    </button>
                  )}
                  {d.status === 'AUTORIZADO' && (
                    <button
                      type="button"
                      onClick={() =>
                        runAction(
                          `/disposals/${d.id}/transitory-writeoff`,
                          undefined,
                          'Baixa de Vida Útil registrada (depreciação parada + timer 12m).',
                        )
                      }
                      className="rounded border border-blue-500 bg-blue-50 px-2.5 py-1 font-semibold text-blue-900 hover:bg-blue-100"
                    >
                      Baixa Vida Útil (Contab.)
                    </button>
                  )}
                  {d.status === 'BAIXA_VIDA_UTIL_CONTA_TRANSITORIA' && (
                    <button
                      type="button"
                      onClick={() =>
                        runAction(
                          `/disposals/${d.id}/publish-showcase`,
                          undefined,
                          'Publicado na Vitrine Estadual Sislog (trava 30 dias corridos).',
                        )
                      }
                      className="rounded border border-erj-navy bg-erj-sky px-2.5 py-1 font-semibold text-erj-navy hover:bg-blue-100"
                    >
                      Publicar na Vitrine (30d)
                    </button>
                  )}
                  {(d.status === 'PUBLICADO_VITRINE_SISLOG' || d.status === 'BAIXA_VIDA_UTIL_CONTA_TRANSITORIA') && (
                    <button
                      type="button"
                      onClick={() =>
                        runAction(
                          `/disposals/${d.id}/definitive-writeoff`,
                          { referenceYear: 2026 },
                          'Baixa Definitiva efetivada!',
                        )
                      }
                      className="rounded border border-red-400 bg-red-50 px-2.5 py-1 font-semibold text-red-900 hover:bg-red-100"
                    >
                      Baixa Definitiva (Contab.)
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </AppShell>
  );
}
