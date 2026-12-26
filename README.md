# SIGBM-RJ — Sistema Integrado de Gestão de Bens Móveis do ERJ

Implementação completa das **7 fases** do Plano Diretor do **SIGBM-RJ**, baseado integralmente no **Decreto Estadual RJ nº 49.289, de 17 de setembro de 2024** (retificado no D.O. de 18/09/2024).

## Arquitetura do Monorepo
- `packages/domain` — Entidades puras, `Money` (bigint), `UUIDv7`, `CalendarDeadlineService` (dias corridos Art. 97), `AesGcmCrypto` (LGPD), máquina de estados, regras de SoD, triagem, inventário, motor de depreciação e desfazimento.
- `packages/contracts` — Schemas Zod compartilhados entre API e Web.
- `packages/database` — 6 migrations PostgreSQL 16 com **`ENABLE` + `FORCE ROW LEVEL SECURITY`**, role `sigbm_app` (`NOBYPASSRLS`), triggers de imutabilidade em `audit_logs` e `patrimonial_number`, views transversais com *Data Minimization* e seed SEPLAG/SES.
- `packages/pdf-templates` — Gerador PDF/A-compatível (`pdf-lib` + `qrcode`) com hash SHA-256, código verificador e carimbo de tempo (TSA).
- `apps/api` — NestJS Modular Monolith com Arquitetura Hexagonal (*Ports & Adapters*): `SigrhAuthPort`, `DoerjPort`, `SeiRjPort`, `SiafeContabilidadePort`, `StoragePort` e `AntivirusPort` (todos com `MockAdapter` funcional). Inclui Helmet, rate limiting, logs estruturados JSON, Swagger (`/api/docs`) e métricas Prometheus (`/api/v1/metrics`).
- `apps/web` — Next.js 15 (App Router) + Tailwind CSS com dashboards institucionais (`/dashboard`, `/ingresso`, `/custodia`, `/inventario`, `/inventario/coletor` PWA offline-first com IndexedDB, `/contabilidade`, `/desfazimento`, `/vitrine-sislog` e `/auditoria` CGE/TCE-RJ).
- `tests/security-rls` — Testes negativos automatizados de isolamento RLS multi-UG, imutabilidade de `audit_logs`, triggers de SoD, Art. 48 e Vitrine Sislog contra PostgreSQL 16 real.
- `tests/e2e` — Suíte Playwright cobrindo todo o ciclo de vida legal do Decreto.

## Como Executar Localmente
```bash
cp .env.example .env
docker compose up -d
pnpm install
pnpm build
pnpm db:migrate
pnpm db:seed
pnpm typecheck
pnpm lint
pnpm test
```

Consulte [PLAN.md](./PLAN.md), [AGENTS.md](./AGENTS.md) e [docs/RUNBOOK_DEPLOY.md](./docs/RUNBOOK_DEPLOY.md).
