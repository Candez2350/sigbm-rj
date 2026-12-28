'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';

interface AssetRow {
  id: string;
  patrimonial_number: string;
  description: string;
  status: string;
}

interface OrgUnit {
  id: string;
  name: string;
  type: string;
}

interface UserRow {
  id: string;
  full_name: string;
  employment_type: string;
}

interface MovementRow {
  id: string;
  movement_type: string;
  status: string;
  sei_process_number: string | null;
  verification_code: string | null;
}

interface CautelaRow {
  id: string;
  status: string;
  redirected_to_supervisor: boolean;
  exception_applied: boolean;
  sei_process_number: string | null;
  verification_code: string | null;
}

export default function CustodiaPage() {
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [cautelas, setCautelas] = useState<CautelaRow[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [movAssetId, setMovAssetId] = useState('');
  const [movType, setMovType] = useState<'DISTRIBUICAO_INICIAL' | 'REMANEJAMENTO'>('DISTRIBUICAO_INICIAL');
  const [movUnitId, setMovUnitId] = useState('');
  const [movReceiverId, setMovReceiverId] = useState('');

  const [cauAssetId, setCauAssetId] = useState('');
  const [cauUserId, setCauUserId] = useState('');
  const [cauJust, setCauJust] = useState('');

  async function reload() {
    const [a, u, us, m, c] = await Promise.all([
      apiFetch<AssetRow[]>('/assets').catch(() => []),
      apiFetch<OrgUnit[]>('/org-units').catch(() => []),
      apiFetch<UserRow[]>('/users').catch(() => []),
      apiFetch<MovementRow[]>('/movements').catch(() => []),
      apiFetch<CautelaRow[]>('/cautelas').catch(() => []),
    ]);
    setAssets(a);
    setUnits(u);
    setUsers(us);
    setMovements(m);
    setCautelas(c);
    if (!movAssetId && a[0]) setMovAssetId(a[0].id);
    if (!cauAssetId && a[0]) setCauAssetId(a[0].id);
    if (!movUnitId && u[0]) setMovUnitId(u[0].id);
    if (!movReceiverId && us[0]) setMovReceiverId(us[0].id);
    if (!cauUserId && us[0]) setCauUserId(us[0].id);
  }

  useEffect(() => {
    void reload();
  }, []);

  async function handleCreateMovement(ev: React.FormEvent) {
    ev.preventDefault();
    setFeedback(null);
    try {
      const res = await apiFetch<{ verificationCode: string; seiProcessNumber: string }>(
        '/movements',
        {
          method: 'POST',
          body: JSON.stringify({
            assetId: movAssetId,
            movementType: movType,
            toUnitId: movUnitId,
            receiverUserId: movReceiverId,
          }),
        },
      );
      setFeedback({
        type: 'ok',
        text: `Guia emitida (${res.seiProcessNumber}) · Código ${res.verificationCode}. Aguardando aceite do destinatário.`,
      });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  async function handleAcceptMovement(id: string) {
    setFeedback(null);
    try {
      await apiFetch(`/movements/${id}/accept`, { method: 'POST' });
      setFeedback({ type: 'ok', text: 'Aceite registrado (Dupla Custódia concluída — Art. 53).' });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  async function handleIssueCautela(ev: React.FormEvent) {
    ev.preventDefault();
    setFeedback(null);
    try {
      const res = await apiFetch<{
        redirectedToSupervisor: boolean;
        reason: string;
        verificationCode: string;
      }>('/cautelas', {
        method: 'POST',
        body: JSON.stringify({
          assetId: cauAssetId,
          targetUserId: cauUserId,
          exclusiveUseJustification: cauJust || undefined,
        }),
      });
      setFeedback({
        type: 'ok',
        text: `Cautela emitida (${res.verificationCode}). ${res.reason}`,
      });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  async function handleReturnCautela(id: string) {
    setFeedback(null);
    try {
      await apiFetch(`/cautelas/${id}/return`, { method: 'POST' });
      setFeedback({ type: 'ok', text: 'Baixa de Termo de Cautela registrada.' });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  return (
    <AppShell
      title="Custódia, Movimentação e Termo de Cautela"
      subtitle="Dupla custódia (Art. 53), trava de vínculo precário (Art. 15) e Certidão de Nada Consta (Arts. 10-12)"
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
        <form onSubmit={handleCreateMovement} className="rounded-xl border bg-white p-5 shadow-sm space-y-3 text-xs">
          <h2 className="text-sm font-bold text-erj-navy">Nova Guia de Movimentação (Art. 53)</h2>
          <div>
            <label className="font-semibold text-slate-700">Bem Patrimonial</label>
            <select
              required
              value={movAssetId}
              onChange={(e) => setMovAssetId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
            >
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.patrimonial_number} — {a.description} ({a.status})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold text-slate-700">Tipo</label>
              <select
                value={movType}
                onChange={(e) => setMovType(e.target.value as 'DISTRIBUICAO_INICIAL' | 'REMANEJAMENTO')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
              >
                <option value="DISTRIBUICAO_INICIAL">DISTRIBUICAO_INICIAL</option>
                <option value="REMANEJAMENTO">REMANEJAMENTO</option>
              </select>
            </div>
            <div>
              <label className="font-semibold text-slate-700">Unidade Destino</label>
              <select
                required
                value={movUnitId}
                onChange={(e) => setMovUnitId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
              >
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="font-semibold text-slate-700">Destinatário (teste enviar para si mesmo p/ ver bloqueio SoD)</label>
            <select
              required
              value={movReceiverId}
              onChange={(e) => setMovReceiverId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name} ({u.employment_type})
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="rounded-lg bg-erj-navy px-4 py-2 font-semibold text-white hover:bg-erj-blue">
            Emitir Guia PDF/A
          </button>
        </form>

        <form onSubmit={handleIssueCautela} className="rounded-xl border bg-white p-5 shadow-sm space-y-3 text-xs">
          <h2 className="text-sm font-bold text-erj-navy">Emitir Termo de Cautela (Arts. 14-15 · Step-Up)</h2>
          <div>
            <label className="font-semibold text-slate-700">Bem Patrimonial</label>
            <select
              required
              value={cauAssetId}
              onChange={(e) => setCauAssetId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
            >
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.patrimonial_number} — {a.description}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="font-semibold text-slate-700">Utilizador (Estagiário/Terceirizado redireciona p/ chefia)</label>
            <select
              required
              value={cauUserId}
              onChange={(e) => setCauUserId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name} ({u.employment_type})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="font-semibold text-slate-700">Justificativa de Uso Exclusivo</label>
            <input
              value={cauJust}
              onChange={(e) => setCauJust(e.target.value)}
              placeholder="Uso em atividade externa / home office"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </div>
          <button type="submit" className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800">
            Emitir Termo de Cautela
          </button>
        </form>
      </div>

      <div className="mb-6 rounded-xl border bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold text-erj-navy">
          Guias de Movimentação ({movements.length})
        </h2>
        <div className="space-y-2 text-xs">
          {movements.length === 0 ? (
            <p className="text-slate-500">Nenhuma guia registrada ou perfil não autenticado.</p>
          ) : (
            movements.map((m) => (
              <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3">
                <div>
                  <span className="font-semibold text-erj-navy">{m.movement_type}</span> · SEI:{' '}
                  {m.sei_process_number ?? '—'} ·{' '}
                  <span className="font-mono text-slate-600">{m.verification_code ?? ''}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-blue-100 px-2.5 py-0.5 font-semibold text-erj-navy">
                    {m.status}
                  </span>
                  {m.status === 'PENDENTE_ACEITE' && (
                    <button
                      type="button"
                      onClick={() => handleAcceptMovement(m.id)}
                      className="rounded border border-emerald-500 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-900 hover:bg-emerald-100"
                    >
                      Aceitar Recebimento
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-xl border bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold text-erj-navy">
          Termos de Cautela ({cautelas.length})
        </h2>
        <div className="space-y-2 text-xs">
          {cautelas.length === 0 ? (
            <p className="text-slate-500">Nenhum termo de cautela emitido.</p>
          ) : (
            cautelas.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3">
                <div>
                  <span className="font-mono font-semibold text-erj-navy">{c.verification_code}</span> ·{' '}
                  SEI: {c.sei_process_number ?? '—'}
                  {c.redirected_to_supervisor && (
                    <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">
                      Redirecionado à Chefia (Art. 15)
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-blue-100 px-2.5 py-0.5 font-semibold text-erj-navy">
                    {c.status}
                  </span>
                  {c.status === 'ATIVA' && (
                    <button
                      type="button"
                      onClick={() => handleReturnCautela(c.id)}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold hover:bg-slate-100"
                    >
                      Baixar Cautela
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
