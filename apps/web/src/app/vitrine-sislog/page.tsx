'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';

interface ShowcaseRow {
  id: string;
  patrimonial_number: string;
  public_description: string;
  conservation_state: string;
  inservible_subtype: string;
  min_release_date: string;
  status: string;
}

export default function VitrineSislogPage() {
  const [items, setItems] = useState<ShowcaseRow[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  async function reload() {
    const res = await apiFetch<ShowcaseRow[]>('/showcase').catch(() => []);
    setItems(res);
  }

  useEffect(() => {
    void reload();
  }, []);

  async function handleInterest(listingId: string) {
    setFeedback(null);
    try {
      await apiFetch(`/showcase/${listingId}/interest`, {
        method: 'POST',
        body: JSON.stringify({ notes: 'Interesse institucional manifestado via Vitrine Estadual Sislog.' }),
      });
      setFeedback({ type: 'ok', text: 'Interesse registrado com sucesso (log cross-tenant gravado)!' });
      await reload();
    } catch (err) {
      setFeedback({ type: 'err', text: String(err) });
    }
  }

  return (
    <AppShell
      title="Vitrine Estadual de Inservíveis — Sislog (Art. 84)"
      subtitle="Canal transversal controlado (Data Minimization) com trava dura de 30 dias corridos antes de alienação externa"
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

      <div className="grid gap-4 md:grid-cols-3">
        {items.length === 0 ? (
          <div className="col-span-3 rounded-xl border bg-white p-6 text-sm text-slate-500">
            Nenhum bem publicado na Vitrine Estadual ou sessão não autenticada.
          </div>
        ) : (
          items.map((item) => (
            <div key={item.id} className="rounded-xl border bg-white p-5 shadow-sm">
              <p className="font-mono text-xs font-bold text-erj-navy">{item.patrimonial_number}</p>
              <h2 className="mt-1 font-semibold text-slate-900">{item.public_description}</h2>
              <p className="mt-1 text-xs text-slate-600">
                Estado: {item.conservation_state} · {item.inservible_subtype}
              </p>
              <p className="mt-2 text-xs font-medium text-amber-800">
                Liberação mínima (30d): {String(item.min_release_date).slice(0, 10)}
              </p>
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="inline-block rounded-full bg-erj-sky px-2.5 py-0.5 text-[11px] font-semibold text-erj-navy">
                  {item.status}
                </span>
                {item.status === 'PUBLICADO' && (
                  <button
                    type="button"
                    onClick={() => handleInterest(item.id)}
                    className="rounded-lg bg-erj-navy px-3 py-1 text-[11px] font-semibold text-white hover:bg-erj-blue"
                  >
                    Manifestar Interesse (Art. 84)
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </AppShell>
  );
}
