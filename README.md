# SIGBM-RJ — Sistema Integrado de Gestão de Bens Móveis do ERJ

Implementação completa das **7 fases** do Plano Diretor do **SIGBM-RJ**, baseado integralmente no **Decreto Estadual RJ nº 49.289, de 17 de setembro de 2024** (retificado no D.O. de 18/09/2024).

## Arquitetura do Monorepo
- `packages/domain` — Entidades puras, `Money` (bigint), `UUIDv7`, `CalendarDeadlineService` (dias corridos Art. 97), `AesGcmCrypto` (LGPD), máquina de estados, regras de SoD, triagem, inventário, motor de depreciação e desfazimento.
- `packages/contracts` — Schemas Zod compartilhados entre API e Web.
- `packages/database` — 6 migrations PostgreSQL 16 com **`ENABLE` + `FORCE ROW LEVEL SECURITY`**, role `sigbm_app` (`NOBYPASSRLS`), triggers de imutabilidade em `audit_logs` e `patrimonial_number`, views transversais com *Data Minimization* e seed SEPLAG/SES.
- `packages/pdf-templates` — Gerador PDF/A-compatível (`pdf-lib` + `qrcode`) com hash SHA-256, código verificador e carimbo de tempo (TSA).
- `apps/api` — NestJS Modular Monolith com Arquitetura Hexagonal (*Ports & Adapters*): `SigrhAuthPort`, `DoerjPort`, `SeiRjPort`, `SiafeContabilidadePort`, `StoragePort` e `AntivirusPort` (todos com `MockAdapter` funcional). Inclui Helmet, rate limiting, logs estruturados JSON, Swagger (`/api/docs`) e métricas Prometheus (`/api/v1/metrics`).
- `apps/web` — Next.js 15 (App Router) + Tailwind CSS com proxy same-origin `/api/v1` e telas interativas para testes de usabilidade (`/dashboard`, `/ingresso`, `/custodia`, `/inventario`, `/inventario/coletor` PWA offline-first com IndexedDB, `/contabilidade`, `/desfazimento`, `/vitrine-sislog` e `/auditoria` CGE/TCE-RJ).
- `tests/security-rls` — Testes negativos automatizados de isolamento RLS multi-UG, imutabilidade de `audit_logs`, triggers de SoD, Art. 48 e Vitrine Sislog contra PostgreSQL 16 real.
- `tests/e2e` — Suíte Playwright cobrindo todo o ciclo de vida legal do Decreto.

## Deploy Local em Documentos (Testes de Usabilidade)

### Pré-requisitos
- Docker Desktop (ou Docker Engine + Compose)
- Node.js 22+
- pnpm 9+

### Windows (PowerShell)
```powershell
cd "$HOME\Documents"
git clone https://github.com/Candez2350/sigbm-rj.git
cd sigbm-rj
.\scripts\deploy-local.ps1
```

### macOS / Linux
```bash
cd ~/Documents # ou ~/Documentos, conforme o idioma do sistema
git clone https://github.com/Candez2350/sigbm-rj.git
cd sigbm-rj
./scripts/deploy-local.sh
```

### Perfis Demo para Testes (Senha: `Sigbm@2026` | TOTP MFA mock: `000000`)
| Perfil | E-mail | Papel / Escopo |
| :--- | :--- | :--- |
| Gestor SEPLAG | `gestor.seplag@rj.gov.br` | `GESTOR_BENS_MOVEIS` (UG SEPLAG) |
| Agente UA SEPLAG | `agente.seplag@rj.gov.br` | `AGENTE_BENS_MOVEIS` (UA Própria) |
| Titular UG SEPLAG | `titular.seplag@rj.gov.br` | `TITULAR_UG` (UG SEPLAG) |
| Contabilidade SEPLAG | `contador.seplag@rj.gov.br` | `CONTABILIDADE_SETORIAL` (UG SEPLAG) |
| Governador ERJ | `governador@rj.gov.br` | `GOVERNADOR` (GLOBAL_READ / Alçada) |
| Órgão Central Sislog | `sislog@rj.gov.br` | `ORGAO_CENTRAL_SISLOG` (SISLOG_ADMIN) |
| Auditor CGE/TCE-RJ | `auditor.cge@rj.gov.br` | `AUDITOR_CONTROLE` (READ_ONLY global) |
| Gestor SES (Outra UG) | `gestor.ses@rj.gov.br` | `GESTOR_BENS_MOVEIS` (Testa isolamento RLS) |

## Execução Manual (Passo a Passo)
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
pnpm test:e2e
```

Consulte [PLAN.md](./PLAN.md), [AGENTS.md](./AGENTS.md) e [docs/RUNBOOK_DEPLOY.md](./docs/RUNBOOK_DEPLOY.md).
