'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';

const MODALITIES = [
  'COMPRA',
  'CONVENIO',
  'CONTRATO',
  'TRANSFERENCIA',
  'DOACAO',
  'ADJUDICACAO',
  'DACAO_EM_PAGAMENTO',
  'PRODUCAO_PROPRIA_REAPROVEITAMENTO',
  'APREENSAO',
  'PROCRIACAO',
  'PERMUTA',
  'ACHADOS',
] as const;

interface OrgUnit {
  id: string;
  name: string;
  type: string;
}

interface EntryRow {
  id: string;
  modality: string;
  complexity: string;
  description: string;
  stage: string;
  triage_outcome: string | null;
  sei_process_number: string | null;
}

interface AssetRow {
  id: string;
  patrimonial_number: string;
  description: string;
  status: string;
  acquisition_value: string;
  net_book_value: string;
}

interface IncorporatedResult {
  id: string;
  patrimonialNumber: string;
  acquisitionValue: string;
  status: string;
  qrCodeSvg: string;
}

export default function IngressoPage() {
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [entries, setEntries] = useState<EntryRow[]>([]);
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [lastIncorporated, setLastIncorporated] = useState<IncorporatedResult | null>(null);

  // Entry form
  const [modality, setModality] = useState<string>('COMPRA');
  const [complexity, setComplexity] = useState<'BAIXA' | 'MEDIA' | 'ALTA'>('BAIXA');
  const [entryDesc, setEntryDesc] = useState('');
  const [categoryName, setCategoryName] = useState('Equipamento TIC');
  const [seiProcessNumber, setSeiProcessNumber] = useState('');

  // Incorporate form
  const [incEntryId, setIncEntryId] = useState('');
  const [incUnitId, setIncUnitId] = useState('');
  const [incDesc, setIncDesc] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('5000.00');
  const [nonRecoverableTaxes, setNonRecoverableTaxes] = useState('0.00');
  const [discounts, setDiscounts] = useState('0.00');
  const [directSetupCosts, setDirectSetupCosts] = useState('0.00');
  const [usefulLifeMonths, setUsefulLifeMonths] = useState('60');
  const [residualValue, setResidualValue] = useState('500.00');
  const [isCulturalAsset, setIsCulturalAsset] = useState(false);
  const [isLivestock, setIsLivestock] = useState(false);
  const [isExclusiveUse, setIsExclusiveUse] = useState(false);
  const [isArtWork, setIsArtWork] = useState(false);
  const [isHazardousWaste, setIsHazardousWaste] = useState(false);

  async function reload() {
    const [a, e, u] = await Promise.all([
      apiFetch<AssetRow[]>('/assets').catch(() => []),
      apiFetch<EntryRow[]>('/asset-entries').catch(() => []),
      apiFetch<OrgUnit[]>('/org-units').catch(() => []),
    ]);
    setAssets(a);
    setEntries(e);
    setUnits(u);
    if (!incUnitId && u.length > 0) {
      const preferred = u.find((x) => x.type === 'UA') ?? u[0];
      if (preferred) setIncUnitId(preferred.id);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  async function handleCreateEntry(ev: React.FormEvent) {
    ev.preventDefault();
    setFeedback(null);
    try {
      const created = await apiFetch<{ id: string }>('/asset-entries', {
        method: 'POST',
        body: JSON.stringify({
          modality,
          complexity,
          description: entryDesc,
          categoryName,
          seiProcessNumber: seiProcessNumber || undefined,
        }),
      });
      setEntryDesc('');
      setIncEntryId(created.id);
      setFeedback({ type: 'ok', text: `Ingresso recebido (${created.id.slice(0, 8)}…).` });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  async function handleTriage(id: string) {
    setFeedback(null);
    try {
      const res = await apiFetch<{ outcome: string; acquisitionValue: string }>(
        `/asset-entries/${id}/triage`,
        {
          method: 'POST',
          body: JSON.stringify({
            isNewAcquisition: true,
            alreadyIncorporated: false,
            consumptionCriteria: {
              durabilityAtMostTwoYears: false,
              fragility: false,
              perishability: false,
              incorporability: false,
              transformability: false,
            },
            purchasePrice,
            isRelevantToUg: true,
          }),
        },
      );
      setFeedback({
        type: 'ok',
        text: `Triagem concluída: ${res.outcome} (Valor Art. 42: R$ ${res.acquisitionValue}).`,
      });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  async function handleInspect(id: string) {
    setFeedback(null);
    try {
      await apiFetch(`/asset-entries/${id}/inspect`, {
        method: 'POST',
        body: JSON.stringify({ approved: true, notes: 'Vistoria registrada via UI.' }),
      });
      setFeedback({ type: 'ok', text: 'Vistoria aprovada.' });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  async function handleAccept(id: string) {
    setFeedback(null);
    try {
      await apiFetch(`/asset-entries/${id}/accept`, { method: 'POST' });
      setIncEntryId(id);
      setFeedback({ type: 'ok', text: 'Aceitação concluída! Pronto para incorporação.' });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  async function handleIncorporate(ev: React.FormEvent) {
    ev.preventDefault();
    setFeedback(null);
    try {
      const res = await apiFetch<IncorporatedResult>('/assets/incorporate', {
        method: 'POST',
        body: JSON.stringify({
          entryId: incEntryId || null,
          currentUnitId: incUnitId,
          description: incDesc,
          purchasePrice,
          nonRecoverableTaxes,
          discounts,
          directSetupCosts,
          usefulLifeMonths: Number(usefulLifeMonths),
          residualValue,
          availableForUseAt: new Date().toISOString().slice(0, 10),
          isCulturalAsset,
          isLivestock,
          isExclusiveUse,
          isArtWork,
          isHazardousWaste,
        }),
      });
      setLastIncorporated(res);
      setIncDesc('');
      setFeedback({
        type: 'ok',
        text: `Bem tombado com número imutável ${res.patrimonialNumber} (Art. 48).`,
      });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  return (
    <AppShell
      title="Ingresso, Triagem e Incorporação"
      subtitle="12 modalidades (Art. 25), triagem 5 critérios (Art. 2º), baixo valor (Art. 3º), custo Art. 42 e tombamento imutável (Art. 48)"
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
        <form onSubmit={handleCreateEntry} className="rounded-xl border bg-white p-5 shadow-sm space-y-3">
          <h2 className="text-sm font-bold text-erj-navy">A) Novo Ingresso (Art. 25)</h2>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="font-semibold text-slate-700">Modalidade</label>
              <select
                value={modality}
                onChange={(e) => setModality(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
              >
                {MODALITIES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-semibold text-slate-700">Complexidade (SoD Art. 37)</label>
              <select
                value={complexity}
                onChange={(e) => setComplexity(e.target.value as 'BAIXA' | 'MEDIA' | 'ALTA')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
              >
                <option value="BAIXA">BAIXA</option>
                <option value="MEDIA">MEDIA</option>
                <option value="ALTA">ALTA (exige vistoriador distinto)</option>
              </select>
            </div>
          </div>
          <div className="text-xs">
            <label className="font-semibold text-slate-700">Descrição do Material</label>
            <input
              required
              value={entryDesc}
              onChange={(e) => setEntryDesc(e.target.value)}
              placeholder="Ex.: Notebook Corporativo Dell Latitude"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="font-semibold text-slate-700">Categoria</label>
              <input
                value={categoryName}
                onChange={(e) => setCategoryName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Processo SEI-RJ (opcional)</label>
              <input
                value={seiProcessNumber}
                onChange={(e) => setSeiProcessNumber(e.target.value)}
                placeholder="SEI-120100/0001/2026"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>
          <button
            type="submit"
            className="rounded-lg bg-erj-navy px-4 py-2 text-xs font-semibold text-white hover:bg-erj-blue"
          >
            Registrar Recebimento
          </button>
        </form>

        <form onSubmit={handleIncorporate} className="rounded-xl border bg-white p-5 shadow-sm space-y-3">
          <h2 className="text-sm font-bold text-erj-navy">B) Incorporar e Tombar Bem (Arts. 42 e 48)</h2>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="font-semibold text-slate-700">Unidade</label>
              <select
                required
                value={incUnitId}
                onChange={(e) => setIncUnitId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
              >
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    [{u.type}] {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-semibold text-slate-700">Ingresso Ref. (opcional)</label>
              <input
                value={incEntryId}
                onChange={(e) => setIncEntryId(e.target.value)}
                placeholder="UUID"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
              />
            </div>
          </div>
          <div className="text-xs">
            <label className="font-semibold text-slate-700">Descrição Analítica</label>
            <input
              required
              value={incDesc}
              onChange={(e) => setIncDesc(e.target.value)}
              placeholder="Ex.: Servidor Rack 2U Xeon"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div>
              <label className="font-semibold text-slate-700">Compra (R$)</label>
              <input
                value={purchasePrice}
                onChange={(e) => setPurchasePrice(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Impostos n/ rec.</label>
              <input
                value={nonRecoverableTaxes}
                onChange={(e) => setNonRecoverableTaxes(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Descontos</label>
              <input
                value={discounts}
                onChange={(e) => setDiscounts(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Instalação</label>
              <input
                value={directSetupCosts}
                onChange={(e) => setDirectSetupCosts(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Vida Útil (meses)</label>
              <input
                type="number"
                value={usefulLifeMonths}
                onChange={(e) => setUsefulLifeMonths(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Residual (R$)</label>
              <input
                value={residualValue}
                onChange={(e) => setResidualValue(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5"
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-3 text-[11px] text-slate-700">
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={isCulturalAsset} onChange={(e) => setIsCulturalAsset(e.target.checked)} />
              Bem Cultural
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={isLivestock} onChange={(e) => setIsLivestock(e.target.checked)} />
              Semovente
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={isExclusiveUse} onChange={(e) => setIsExclusiveUse(e.target.checked)} />
              Uso Exclusivo
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={isArtWork} onChange={(e) => setIsArtWork(e.target.checked)} />
              Obra de Arte
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={isHazardousWaste} onChange={(e) => setIsHazardousWaste(e.target.checked)} />
              Resíduo Perigoso (CNORP)
            </label>
          </div>
          <button
            type="submit"
            className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            Incorporar e Gerar Etiqueta QR Code
          </button>
        </form>
      </div>

      {lastIncorporated && (
        <div className="mb-6 flex flex-wrap items-center gap-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <img
            src={`data:image/svg+xml;utf8,${encodeURIComponent(lastIncorporated.qrCodeSvg)}`}
            alt={`QR Code ${lastIncorporated.patrimonialNumber}`}
            className="h-24 w-24 rounded-lg bg-white p-1 border"
          />
          <div className="text-xs">
            <p className="font-bold text-emerald-900">Etiqueta Patrimonial Gerada (Art. 48)</p>
            <p className="mt-1 font-mono text-sm font-bold text-erj-navy">
              {lastIncorporated.patrimonialNumber}
            </p>
            <p className="text-emerald-800">
              Valor de Aquisição (Art. 42): R$ {lastIncorporated.acquisitionValue} · Status:{' '}
              {lastIncorporated.status}
            </p>
          </div>
        </div>
      )}

      <div className="mb-6 rounded-xl border bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold text-erj-navy">Ingressos Pendentes ({entries.length})</h2>
        <div className="space-y-2 text-xs">
          {entries.length === 0 ? (
            <p className="text-slate-500">Nenhum ingresso registrado.</p>
          ) : (
            entries.map((en) => (
              <div key={en.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3">
                <div>
                  <span className="font-semibold text-erj-navy">{en.description}</span> · {en.modality} ·{' '}
                  Complexidade {en.complexity} ·{' '}
                  <span className="rounded-full bg-blue-100 px-2 py-0.5 font-semibold text-erj-navy">
                    {en.stage}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleTriage(en.id)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium hover:bg-slate-100"
                  >
                    Triar
                  </button>
                  {en.stage === 'RECEBIDO' && (
                    <button
                      type="button"
                      onClick={() => handleInspect(en.id)}
                      className="rounded border border-amber-400 bg-amber-50 px-2.5 py-1 font-medium text-amber-900 hover:bg-amber-100"
                    >
                      Vistoriar
                    </button>
                  )}
                  {en.stage === 'VISTORIADO' && (
                    <button
                      type="button"
                      onClick={() => handleAccept(en.id)}
                      className="rounded border border-emerald-500 bg-emerald-50 px-2.5 py-1 font-medium text-emerald-900 hover:bg-emerald-100"
                    >
                      Aceitar
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-xl border bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold text-erj-navy">Bens Incorporados ({assets.length})</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b text-slate-500">
                <th className="py-2 pr-4">Nº Patrimonial</th>
                <th className="py-2 pr-4">Descrição</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Aquisição</th>
                <th className="py-2">Valor Líquido</th>
              </tr>
            </thead>
            <tbody>
              {assets.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-4 text-slate-500">
                    Nenhum bem incorporado ou perfil não autenticado.
                  </td>
                </tr>
              ) : (
                assets.map((a) => (
                  <tr key={a.id} className="border-b last:border-0">
                    <td className="py-2 pr-4 font-mono font-semibold text-erj-navy">
                      {a.patrimonial_number}
                    </td>
                    <td className="py-2 pr-4">{a.description}</td>
                    <td className="py-2 pr-4">{a.status}</td>
                    <td className="py-2 pr-4">R$ {a.acquisition_value}</td>
                    <td className="py-2 font-semibold">R$ {a.net_book_value}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
