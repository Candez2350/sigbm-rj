'use client';

import Link from 'next/link';
import { ClipboardCheck, Smartphone, AlertTriangle } from 'lucide-react';

const TYPES = [
  { id: 'INICIAL', desc: 'Incorporação inicial do acervo da unidade (Art. 56 I).' },
  { id: 'ANUAL', desc: 'Referência obrigatória 31/12 com bloqueio de virada (Art. 56 II).' },
  { id: 'TRANSFERENCIA', desc: 'Exoneração/troca de Gestor ou responsável (Arts. 12 e 56 III).' },
  { id: 'EVENTUAL', desc: 'Solicitado pelo Titular, CGE/AGE ou TCE-RJ (Art. 56 IV).' },
  { id: 'EXTINCAO', desc: 'Encerramento/fusão de UG/UA (Art. 56 V).' },
];

export default function InventarioPage() {
  return (
    <main className="mx-auto max-w-6xl px-6 py-8">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-erj-navy">Inventário Inteligente (Art. 56)</h1>
          <p className="text-sm text-slate-600">
            Consolidação multiunidade, importação de terceirizada (Art. 60) e Termo com 10 campos (Art. 57).
          </p>
        </div>
        <Link
          href="/inventario/coletor"
          className="inline-flex items-center gap-2 rounded-lg bg-erj-navy px-4 py-2 text-sm font-semibold text-white hover:bg-erj-blue"
        >
          <Smartphone className="h-4 w-4" /> Abrir Coletor Offline (PWA)
        </Link>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {TYPES.map((t) => (
          <div key={t.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-2 text-erj-navy">
              <ClipboardCheck className="h-5 w-5" />
              <h2 className="font-semibold">{t.id}</h2>
            </div>
            <p className="mt-2 text-xs text-slate-600">{t.desc}</p>
          </div>
        ))}
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
          <div className="flex items-center gap-2 text-amber-800">
            <AlertTriangle className="h-5 w-5" />
            <h2 className="font-semibold">Regra Art. 20 & Art. 64</h2>
          </div>
          <p className="mt-2 text-xs text-amber-900">
            Conservação EXCELENTE é bloqueada para bens com mais de 1 ano. Extraviados sem justificativa
            são encaminhados automaticamente à Corregedoria via SEI-RJ.
          </p>
        </div>
      </div>
    </main>
  );
}
