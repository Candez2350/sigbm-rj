import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'SIGBM-RJ — Sistema Integrado de Gestão de Bens Móveis do ERJ',
  description:
    'Gestão patrimonial em conformidade com o Decreto Estadual RJ nº 49.289/2024 (retificado em 18/09/2024).',
  manifest: '/manifest.json',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body className="min-h-screen font-sans antialiased">{children}</body>
    </html>
  );
}
