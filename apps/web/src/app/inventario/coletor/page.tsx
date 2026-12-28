'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Wifi, WifiOff, Camera, RefreshCw, QrCode, CheckCircle2, AlertCircle } from 'lucide-react';
import {
  enqueueOfflineMutation,
  listOfflineMutations,
  markMutationsSynced,
  type OfflineInventoryMutation,
} from '@/lib/offline-inventory-db';

import { API_URL } from '@/lib/api';

export default function ColetorOfflinePage() {
  const [online, setOnline] = useState(true);
  const [inventoryId, setInventoryId] = useState('');
  const [patrimonialNumber, setPatrimonialNumber] = useState('');
  const [unitId, setUnitId] = useState('01950000-0000-7000-8000-000000000012');
  const [findingStatus, setFindingStatus] = useState<'LOCALIZADO' | 'ACHADO' | 'EXTRAVIADO'>('LOCALIZADO');
  const [conservationState, setConservationState] = useState<'EXCELENTE' | 'BOM' | 'REGULAR' | 'PESSIMO'>('BOM');
  const [functionalCondition, setFunctionalCondition] = useState<'EM_USO' | 'ARMAZENADO' | 'INSERVIVEL'>('EM_USO');
  const [acquiredMoreThanOneYear, setAcquiredMoreThanOneYear] = useState(true);
  const [photoBase64, setPhotoBase64] = useState<string | undefined>(undefined);
  const [queue, setQueue] = useState<OfflineInventoryMutation[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setOnline(navigator.onLine);
    const params = new URLSearchParams(window.location.search);
    const prefillId = params.get('inventoryId');
    if (prefillId) setInventoryId(prefillId);
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    listOfflineMutations().then(setQueue).catch(() => {});
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const art20Blocked = acquiredMoreThanOneYear && conservationState === 'EXCELENTE';

  function handlePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setPhotoBase64(String(reader.result));
    reader.readAsDataURL(file);
  }

  async function handleSaveLocal(e: React.FormEvent) {
    e.preventDefault();
    if (art20Blocked) {
      setFeedback('Bloqueio Art. 20: bem com mais de 1 ano não pode ser EXCELENTE. Selecione BOM.');
      return;
    }
    if (!patrimonialNumber.trim()) {
      setFeedback('Informe ou escaneie o número patrimonial / QR Code.');
      return;
    }
    const mutation: OfflineInventoryMutation = {
      clientMutationId: `pwa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      inventoryId: inventoryId || 'draft-offline',
      patrimonialNumberScanned: patrimonialNumber.trim(),
      unitId,
      findingStatus,
      conservationState,
      functionalCondition,
      photoBase64,
      collectedAt: new Date().toISOString(),
      synced: false,
    };
    await enqueueOfflineMutation(mutation);
    const updated = await listOfflineMutations();
    setQueue(updated);
    setPatrimonialNumber('');
    setPhotoBase64(undefined);
    setFeedback(`Item ${mutation.patrimonialNumberScanned} salvo localmente no IndexedDB.`);
  }

  async function handleSync() {
    const pending = queue.filter((q) => !q.synced);
    if (pending.length === 0) {
      setFeedback('Nenhum item pendente de sincronização.');
      return;
    }
    if (!inventoryId) {
      setFeedback('Informe o UUID do inventário aberto para sincronizar com a API.');
      return;
    }
    const token = typeof window !== 'undefined' ? window.localStorage.getItem('sigbm_token') : null;
    try {
      const res = await fetch(`${API_URL}/inventories/${inventoryId}/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          items: pending.map((p) => ({
            clientMutationId: p.clientMutationId,
            patrimonialNumberScanned: p.patrimonialNumberScanned,
            unitId: p.unitId,
            findingStatus: p.findingStatus,
            conservationState: p.conservationState,
            functionalCondition: p.functionalCondition,
            photoBase64: p.photoBase64,
            collectedAt: p.collectedAt,
          })),
        }),
      });
      if (!res.ok) throw new Error(`Falha HTTP ${res.status}`);
      await markMutationsSynced(pending.map((p) => p.clientMutationId));
      setQueue(await listOfflineMutations());
      setFeedback(`${pending.length} coleta(s) sincronizada(s) com idempotência!`);
    } catch (err) {
      setFeedback(`Sem conexão ou erro de sincronização (dados mantidos localmente): ${String(err)}`);
    }
  }

  const pendingCount = queue.filter((q) => !q.synced).length;

  return (
    <main className="mx-auto max-w-3xl px-4 py-6">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <Link href="/inventario" className="text-xs font-medium text-erj-blue hover:underline">
            ← Voltar para Inventários
          </Link>
          <h1 className="text-xl font-bold text-erj-navy">Coletor Físico Offline (PWA)</h1>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
            online ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
          }`}
        >
          {online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
          {online ? 'Online' : 'Offline-First (IndexedDB)'}
        </span>
      </div>

      <form onSubmit={handleSaveLocal} className="space-y-4 rounded-xl border bg-white p-5 shadow-sm">
        <div>
          <label className="block text-xs font-semibold text-slate-700">UUID do Inventário</label>
          <input
            value={inventoryId}
            onChange={(e) => setInventoryId(e.target.value)}
            placeholder="01950000-..."
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <QrCode className="h-3.5 w-3.5" /> Número Patrimonial / QR Code Lido
          </label>
          <input
            value={patrimonialNumber}
            onChange={(e) => setPatrimonialNumber(e.target.value)}
            placeholder="UG-120100-000001"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700">Status Físico</label>
            <select
              value={findingStatus}
              onChange={(e) => setFindingStatus(e.target.value as 'LOCALIZADO' | 'ACHADO' | 'EXTRAVIADO')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="LOCALIZADO">LOCALIZADO</option>
              <option value="ACHADO">ACHADO (Sobra física)</option>
              <option value="EXTRAVIADO">EXTRAVIADO</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Unidade (UUID)</label>
            <input
              value={unitId}
              onChange={(e) => setUnitId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700">Conservação (Art. 20)</label>
            <select
              value={conservationState}
              onChange={(e) =>
                setConservationState(e.target.value as 'EXCELENTE' | 'BOM' | 'REGULAR' | 'PESSIMO')
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="EXCELENTE">EXCELENTE</option>
              <option value="BOM">BOM</option>
              <option value="REGULAR">REGULAR</option>
              <option value="PESSIMO">PESSIMO</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Condição Funcional (Art. 21)</label>
            <select
              value={functionalCondition}
              onChange={(e) =>
                setFunctionalCondition(e.target.value as 'EM_USO' | 'ARMAZENADO' | 'INSERVIVEL')
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="EM_USO">EM_USO</option>
              <option value="ARMAZENADO">ARMAZENADO</option>
              <option value="INSERVIVEL">INSERVIVEL</option>
            </select>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={acquiredMoreThanOneYear}
            onChange={(e) => setAcquiredMoreThanOneYear(e.target.checked)}
          />
          Bem adquirido há mais de 1 ano (ativa validação Art. 20)
        </label>

        {art20Blocked && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            Art. 20: bens com mais de 1 ano não podem ser classificados como EXCELENTE. Sugestão: BOM.
          </div>
        )}

        <div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
            <Camera className="h-4 w-4" /> Capturar / Anexar Foto
            <input type="file" accept="image/*" capture="environment" onChange={handlePhoto} className="hidden" />
          </label>
          {photoBase64 && <span className="ml-2 text-xs text-emerald-700">Foto anexada ✓</span>}
        </div>

        <div className="flex gap-3">
          <button
            type="submit"
            disabled={art20Blocked}
            className="flex-1 rounded-lg bg-erj-navy px-4 py-2 text-sm font-semibold text-white hover:bg-erj-blue disabled:opacity-50"
          >
            Registrar Coleta Local (Offline)
          </button>
          <button
            type="button"
            onClick={handleSync}
            className="inline-flex items-center gap-2 rounded-lg border border-erj-navy px-4 py-2 text-sm font-semibold text-erj-navy hover:bg-erj-sky"
          >
            <RefreshCw className="h-4 w-4" /> Sincronizar ({pendingCount})
          </button>
        </div>

        {feedback && <p className="text-xs font-medium text-slate-700">{feedback}</p>}
      </form>

      <section className="mt-6 rounded-xl border bg-white p-4 shadow-sm">
        <h2 className="text-sm font-bold text-erj-navy">Fila Local IndexedDB ({queue.length})</h2>
        <div className="mt-3 space-y-2">
          {queue.length === 0 ? (
            <p className="text-xs text-slate-500">Nenhuma coleta registrada ainda.</p>
          ) : (
            queue.map((q) => (
              <div
                key={q.clientMutationId}
                className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold">{q.patrimonialNumberScanned}</span> ·{' '}
                  {q.findingStatus} · {q.conservationState}
                </div>
                <span className={q.synced ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                  {q.synced ? (
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Sincronizado
                    </span>
                  ) : (
                    'Pendente'
                  )}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </main>
  );
}
