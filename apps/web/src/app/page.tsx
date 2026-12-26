import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="mx-auto max-w-6xl px-6 py-12">
      <div className="rounded-2xl bg-erj-navy p-8 text-white shadow-lg">
        <p className="text-xs font-semibold uppercase tracking-widest text-amber-300">
          Governo do Estado do Rio de Janeiro · Decreto nº 49.289/2024
        </p>
        <h1 className="mt-2 text-3xl font-bold">
          SIGBM-RJ — Sistema Integrado de Gestão de Bens Móveis
        </h1>
        <p className="mt-3 max-w-3xl text-sm text-blue-100">
          Plataforma multi-tenant com isolamento físico PostgreSQL RLS, segregação de funções (SoD)
          no domínio, trilha de auditoria forense append-only (SHA-256) e coletor PWA offline-first.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/dashboard"
            className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-erj-navy hover:bg-blue-50"
          >
            Painel Executivo
          </Link>
          <Link
            href="/inventario/coletor"
            className="rounded-lg border border-white/40 px-4 py-2 text-sm font-semibold text-white hover:bg-white/10"
          >
            PWA Coletor Offline
          </Link>
          <Link
            href="/auditoria"
            className="rounded-lg border border-amber-300/60 px-4 py-2 text-sm font-semibold text-amber-200 hover:bg-white/10"
          >
            Portal CGE / TCE-RJ
          </Link>
        </div>
      </div>
    </main>
  );
}
