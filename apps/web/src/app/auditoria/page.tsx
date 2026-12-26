'use client';

import { useEffect, useState } from 'react';
import { ShieldCheck, Download, CheckCircle2, AlertTriangle } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';

interface AuditRow {
  seq: string;
  id: string;
  actor_id: string;
  role_at_time: string;
  action: string;
  entity_type: string;
  entity_id: string;
  sei_reference: string | null;
  entry_hash: string;
  created_at: string;
}

interface VerificationResult {
  valid: boolean;
  checkedCount: number;
  reason?: string;
}

export default function AuditoriaPage() {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [verification, setVerification] = useState<VerificationResult | null>(null);

  useEffect(() => {
    apiFetch<AuditRow[]>('/audit-logs?limit=100').then(setLogs).catch(() => {});
  }, []);

  async function verifyChain() {
    try {
      const res = await apiFetch<VerificationResult>('/audit-logs/verify');
      setVerification(res);
    } catch (e) {
      setVerification({ valid: false, checkedCount: 0, reason: String(e) });
    }
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(logs, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sigbm-audit-trail-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportCsv() {
    const header = 'seq,id,role_at_time,action,entity_type,entity_id,sei_reference,entry_hash,created_at';
    const lines = logs.map((l) =>
      [
        l.seq,
        l.id,
        l.role_at_time,
        l.action,
        l.entity_type,
        l.entity_id,
        l.sei_reference ?? '',
        l.entry_hash,
        l.created_at,
      ].join(','),
    );
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sigbm-audit-trail-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <AppShell
      title="Portal de Auditoria CGE/AGE & TCE-RJ (READ_ONLY)"
      subtitle="Trilha forense imutável (append-only) com encadeamento criptográfico SHA-256 e log obrigatório de acesso"
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={verifyChain}
          className="inline-flex items-center gap-2 rounded-lg bg-erj-navy px-4 py-2 text-sm font-semibold text-white hover:bg-erj-blue"
        >
          <ShieldCheck className="h-4 w-4" /> Verificar Cadeia SHA-256
        </button>
        <button
          type="button"
          onClick={exportJson}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <Download className="h-4 w-4" /> Exportar JSON
        </button>
        <button
          type="button"
          onClick={exportCsv}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <Download className="h-4 w-4" /> Exportar CSV
        </button>
      </div>

      {verification && (
        <div
          className={`mb-4 flex items-center gap-2 rounded-xl border p-4 text-xs font-semibold ${
            verification.valid
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {verification.valid ? (
            <>
              <CheckCircle2 className="h-4 w-4" /> Cadeia criptográfica ÍNTEGRA ({verification.checkedCount}{' '}
              registro(s) verificado(s)).
            </>
          ) : (
            <>
              <AlertTriangle className="h-4 w-4" /> Falha na verificação: {verification.reason}
            </>
          )}
        </div>
      )}

      <div className="rounded-xl border bg-white p-5 shadow-sm overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b text-slate-500">
              <th className="py-2 pr-3">Seq</th>
              <th className="py-2 pr-3">Ação</th>
              <th className="py-2 pr-3">Papel</th>
              <th className="py-2 pr-3">Entidade</th>
              <th className="py-2 pr-3">Hash SHA-256</th>
              <th className="py-2">Data</th>
            </tr>
          </thead>
          <tbody>
            {logs.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-4 text-slate-500">
                  Autentique-se como Auditor CGE/TCE-RJ ou Gestor para visualizar a trilha.
                </td>
              </tr>
            ) : (
              logs.map((l) => (
                <tr key={l.id} className="border-b last:border-0">
                  <td className="py-2 pr-3 font-mono">{l.seq}</td>
                  <td className="py-2 pr-3 font-semibold text-erj-navy">{l.action}</td>
                  <td className="py-2 pr-3">{l.role_at_time}</td>
                  <td className="py-2 pr-3">{l.entity_type}</td>
                  <td className="py-2 pr-3 font-mono text-[11px]">{l.entry_hash.slice(0, 16)}…</td>
                  <td className="py-2 text-slate-500">{new Date(l.created_at).toLocaleString('pt-BR')}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
