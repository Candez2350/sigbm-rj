#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "=== SIGBM-RJ — Deploy Local para Testes de Usabilidade ==="

for cmd in docker node pnpm; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERRO: '$cmd' não encontrado no PATH. Instale $cmd antes de continuar."
    exit 1
  fi
done

if [ ! -f ".env" ]; then
  cp .env.example .env
  echo "[ok] Arquivo .env criado a partir de .env.example"
fi

echo "[1/5] Subindo infraestrutura Docker (PostgreSQL 16, Redis 7, MinIO, Mailpit)..."
docker compose up -d

echo "[2/5] Aguardando PostgreSQL ficar saudável..."
for i in $(seq 1 30); do
  if docker exec sigbm-postgres pg_isready -U postgres -d sigbm_rj >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

echo "[3/5] Instalando dependências e compilando monorepo..."
pnpm install --config.dangerously-allow-all-builds=true
pnpm build

echo "[4/5] Aplicando migrations e seed inicial (SEPLAG + SES)..."
set -a
# shellcheck disable=SC1091
source .env
set +a
pnpm db:migrate
pnpm db:seed

echo "[5/5] Subindo API (:3001) e Web (:3000)..."
node apps/api/dist/main.js > /tmp/sigbm-api.log 2>&1 &
API_PID=$!
NODE_ENV=production ./apps/web/node_modules/.bin/next start apps/web -p 3000 > /tmp/sigbm-web.log 2>&1 &
WEB_PID=$!

cleanup() {
  echo ""
  echo "Encerrando API e Web..."
  kill "$API_PID" "$WEB_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

for i in $(seq 1 30); do
  if curl -sf http://localhost:3000/api/v1/health >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

cat <<EOF

====================================================================
SIGBM-RJ ativo para testes de usabilidade!
  Web App (UI + PWA):   http://localhost:3000
  Painel Executivo:     http://localhost:3000/dashboard
  Swagger OpenAPI:      http://localhost:3000/api/docs
  Mailpit (SMTP UI):    http://localhost:8025
  MinIO Console:        http://localhost:9001

  Perfis Demo (Senha: Sigbm@2026 | TOTP MFA mock: 000000):
    - gestor.seplag@rj.gov.br    (GESTOR_BENS_MOVEIS)
    - agente.seplag@rj.gov.br    (AGENTE_BENS_MOVEIS)
    - titular.seplag@rj.gov.br   (TITULAR_UG)
    - contador.seplag@rj.gov.br  (CONTABILIDADE_SETORIAL)
    - governador@rj.gov.br       (GOVERNADOR)
    - sislog@rj.gov.br           (ORGAO_CENTRAL_SISLOG)
    - auditor.cge@rj.gov.br      (AUDITOR_CONTROLE)
    - gestor.ses@rj.gov.br       (Outra UG — testa isolamento RLS)

Logs: /tmp/sigbm-api.log e /tmp/sigbm-web.log
Pressione Ctrl+C para encerrar.
====================================================================
EOF

wait
