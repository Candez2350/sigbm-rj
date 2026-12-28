'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ClipboardCheck, Smartphone, AlertTriangle } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';

const TYPES = [
  { id: 'INICIAL', desc: 'Incorporação inicial do acervo da unidade (Art. 56 I).' },
  { id: 'ANUAL', desc: 'Referência obrigatória 31/12 com bloqueio de virada (Art. 56 II).' },
  { id: 'TRANSFERENCIA', desc: 'Exoneração/troca de Gestor ou responsável (Arts. 12 e 56 III).' },
  { id: 'EVENTUAL', desc: 'Solicitado pelo Titular, CGE/AGE ou TCE-RJ (Art. 56 IV).' },
  { id: 'EXTINCAO', desc: 'Encerramento/fusão de UG/UA (Art. 56 V).' },
] as const;

interface CommissionRow {
  id: string;
  name: string;
  purpose: string;
}

interface OrgUnit {
  id: string;
  name: string;
  type: string;
}

interface InventoryRow {
  id: string;
  inventory_type: string;
  fiscal_year: number;
  status: string;
  reference_date: string;
  verification_code: string | null;
}

export default function InventarioPage() {
  const [inventories, setInventories] = useState<InventoryRow[]>([]);
  const [commissions, setCommissions] = useState<CommissionRow[]>([]);
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [invType, setInvType] = useState<string>('EVENTUAL');
  const [unitId, setUnitId] = useState('');
  const [commissionId, setCommissionId] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  async function reload() {
    const [inv, com, un] = await Promise.all([
      apiFetch<InventoryRow[]>('/inventories').catch(() => []),
      apiFetch<CommissionRow[]>('/commissions').catch(() => []),
      apiFetch<OrgUnit[]>('/org-units').catch(() => []),
    ]);
    setInventories(inv);
    setCommissions(com);
    setUnits(un);
    if (!unitId && un[0]) {
      const ua = un.find((u) => u.type === 'UA') ?? un[0];
      setUnitId(ua.id);
    }
    if (!commissionId && com[0]) setCommissionId(com[0].id);
  }

  useEffect(() => {
    void reload();
  }, []);

  async function handleQuickCommission() {
    setFeedback(null);
    try {
      const created = await apiFetch<{ id: string }>('/commissions', {
        method: 'POST',
        body: JSON.stringify({
          orgaoId: '01950000-0000-7000-8000-000000000010',
          ugId: '01950000-0000-7000-8000-000000000011',
          targetUnitId: unitId || '01950000-0000-7000-8000-000000000012',
          name: `Comissão Inventário ${new Date().getFullYear()}`,
          purpose: 'INVENTARIO',
          permanency: 'TEMPORARIA',
          doerjActNumber: `DOERJ-UI-${Date.now().toString().slice(-5)}`,
          validFrom: '2026-01-01T00:00:00.000Z',
          members: [
            { userId: '01950000-0001-7000-8000-000000000016', employmentType: 'EFETIVO' },
            { userId: '01950000-0001-7000-8000-000000000017', employmentType: 'COMISSIONADO' },
            { userId: '01950000-0001-7000-8000-000000000018', employmentType: 'EFETIVO' },
          ],
        }),
      });
      setCommissionId(created.id);
      setFeedback({ type: 'ok', text: 'Comissão válida criada (3 membros, ≥ 1 efetivo, ato DOERJ).' });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  async function handleOpenInventory(ev: React.FormEvent) {
    ev.preventDefault();
    setFeedback(null);
    try {
      const res = await apiFetch<{ id: string; seiProcessNumber: string }>('/inventories', {
        method: 'POST',
        body: JSON.stringify({
          targetUnitId: unitId,
          commissionId,
          inventoryType: invType,
          fiscalYear: 2026,
        }),
      });
      setFeedback({ type: 'ok', text: `Inventário aberto (${res.seiProcessNumber}).` });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  async function handleClose(id: string) {
    setFeedback(null);
    try {
      const res = await apiFetch<{ verificationCode: string }>(`/inventories/${id}/close`, {
        method: 'POST',
        body: JSON.stringify({ observations: 'Consolidado via painel de usabilidade (Art. 57).' }),
      });
      setFeedback({ type: 'ok', text: `Inventário encerrado · Termo PDF/A ${res.verificationCode}.` });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  return (
    <AppShell
      title="Inventário Inteligente (Art. 56)"
      subtitle="Consolidação multiunidade, importação de terceirizada (Art. 60) e Termo com 10 campos (Art. 57)"
    >
      <div className="mb-4 flex justify-end">
        <Link
          href="/inventario/coletor"
          className="inline-flex items-center gap-2 rounded-lg bg-erj-navy px-4 py-2 text-sm font-semibold text-white hover:bg-erj-blue"
        >
          <Smartphone className="h-4 w-4" /> Abrir Coletor Offline (PWA)
        </Link>
      </div>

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

      <div className="mb-6 grid gap-4 md:grid-cols-3">
        {TYPES.map((t) => (
          <div key={t.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2 text-erj-navy">
              <ClipboardCheck className="h-4 w-4" />
              <h2 className="text-sm font-semibold">{t.id}</h2>
            </div>
            <p className="mt-1.5 text-xs text-slate-600">{t.desc}</p>
          </div>
        ))}
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <div className="flex items-center gap-2 text-amber-800">
            <AlertTriangle className="h-4 w-4" />
            <h2 className="text-sm font-semibold">Regra Art. 20 & Art. 64</h2>
          </div>
          <p className="mt-1.5 text-xs text-amber-900">
            EXCELENTE é bloqueado para bens com mais de 1 ano. Extraviados sem justificativa vão à Corregedoria via SEI-RJ.
          </p>
        </div>
      </div>

      <form onSubmit={handleOpenInventory} className="mb-6 rounded-xl border bg-white p-5 shadow-sm space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-erj-navy">Abrir Novo Inventário</h2>
          <button
            type="button"
            onClick={handleQuickCommission}
            className="rounded-lg border border-erj-navy/30 bg-erj-sky px-3 py-1.5 font-semibold text-erj-navy hover:bg-blue-100"
          >
            + Criar Comissão Válida (Titular UG)
          </button>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <select
            value={invType}
            onChange={(e) => setInvType(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-2"
          >
            {TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.id}
              </option>
            ))}
          </select>
          <select
            required
            value={unitId}
            onChange={(e) => setUnitId(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-2"
          >
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <select
            required
            value={commissionId}
            onChange={(e) => setCommissionId(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-2"
          >
            <option value="">Selecione a Comissão...</option>
            {commissions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.purpose})
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="rounded-lg bg-erj-navy px-4 py-2 font-semibold text-white hover:bg-erj-blue">
          Abrir Inventário
        </button>
      </form>

      <div className="rounded-xl border bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold text-erj-navy">Inventários ({inventories.length})</h2>
        <div className="space-y-2 text-xs">
          {inventories.length === 0 ? (
            <p className="text-slate-500">Nenhum inventário aberto.</p>
          ) : (
            inventories.map((inv) => (
              <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3">
                <div>
                  <span className="font-semibold text-erj-navy">{inv.inventory_type}</span> ({inv.fiscal_year}) ·{' '}
                  <span className="font-mono">{inv.id.slice(0, 8)}…</span> ·{' '}
                  <span className="rounded-full bg-blue-100 px-2 py-0.5 font-semibold text-erj-navy">
                    {inv.status}
                  </span>
                </div>
                <div className="flex gap-2">
                  <Link
                    href={`/inventario/coletor?inventoryId=${inv.id}`}
                    className="rounded border border-erj-navy/40 bg-white px-2.5 py-1 font-semibold text-erj-navy hover:bg-erj-sky"
                  >
                    Coletar (PWA)
                  </Link>
                  {inv.status !== 'FECHADO' && (
                    <button
                      type="button"
                      onClick={() => handleClose(inv.id)}
                      className="rounded border border-emerald-500 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-900 hover:bg-emerald-100"
                    >
                      Encerrar e Gerar Termo (Art. 57)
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
