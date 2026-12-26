# Runbook de Deploy e Operação — SIGBM-RJ

**Base Normativa:** Decreto Estadual RJ nº 49.289/2024 (retificado em 18/09/2024).

## 1. Requisitos de Produção
- **PostgreSQL 16+** com TLS 1.3 e AES-256 em repouso.
  - A role da aplicação (`sigbm_app`) **NÃO** deve possuir `SUPERUSER` nem `BYPASSRLS`.
  - Migrations executadas por role administrativa separada em pipeline controlado.
- **Redis 7+** (persistência AOF para filas BullMQ de SLA e depreciação).
- **Object Storage S3 / Storage Estadual** com versionamento e criptografia AES-256-GCM.
- **KMS / HashiCorp Vault** para injeção de segredos:
  - `DATABASE_URL`
  - `JWT_SECRET` (mínimo 32 bytes aleatórios)
  - `JWT_REFRESH_SECRET`
  - `LGPD_ENCRYPTION_KEY` (chave hexadecimal 256 bits)

## 2. Procedimento de Deploy
1. Aplicar migrations: `pnpm db:migrate`
2. Validar status de RLS em todas as tabelas de domínio (`pg_tables.rowsecurity = true`).
3. Subir `apps/api` (`node dist/main.js`) atrás de reverse proxy TLS 1.3.
4. Subir `apps/web` (`next start -p 3000`).
5. Verificar saúde:
   - `GET /api/v1/health` -> `200 OK`
   - `GET /api/v1/metrics` -> métricas Prometheus (`sigbm_http_requests_total`, `sigbm_uptime_seconds`).

## 3. Verificação Diária da Trilha de Auditoria (Forensic Ledger)
- Executar diariamente via cron autenticado como `AUDITOR_CONTROLE` ou `ORGAO_CENTRAL_SISLOG`:
  `GET /api/v1/audit-logs/verify`
- Caso `valid: false`, disparar incidente P1 imediato para a **CGE/AGE** com o `brokenEntryId` retornado.

## 4. Backup e Recuperação
- Backup diário lógico (`pg_dump`) + arquivamento contínuo WAL (PITR mínimo 30 dias).
- Teste trimestral de restore em ambiente isolado com verificação obrigatória da cadeia SHA-256 de `audit_logs`.
