'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';

interface AssetRow {
  id: string;
  patrimonial_number: string;
  description: string;
  status: string;
  acquisition_value: string;
  net_book_value: string;
}

export default function IngressoPage() {
  const [assets, setAssets] = useState<AssetRow[]>([]);
  useEffect(() => {
    apiFetch<AssetRow[]>('/assets').then(setAssets).catch(() => {});
  }, []);

  return (
    <AppShell
      title="Ingresso, Triagem e Incorporação"
      subtitle="12 modalidades (Art. 25), triagem 5 critérios (Art. 2º), baixo valor (Art. 3º), custo Art. 42 e tombamento imutável (Art. 48)"
    >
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
