$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location $RootDir

Write-Host "=== SIGBM-RJ — Deploy Local para Testes de Usabilidade (Windows) ===" -ForegroundColor Cyan

foreach ($cmd in @("docker", "node", "pnpm")) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    throw "ERRO: '$cmd' não encontrado no PATH. Instale $cmd antes de continuar."
  }
}

if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "[ok] Arquivo .env criado a partir de .env.example" -ForegroundColor Green
}

Write-Host "[1/5] Subindo infraestrutura Docker (PostgreSQL 16, Redis 7, MinIO, Mailpit)..."
docker compose up -d

Write-Host "[2/5] Aguardando PostgreSQL ficar saudável..."
for ($i = 0; $i -lt 30; $i++) {
  docker exec sigbm-postgres pg_isready -U postgres -d sigbm_rj *> $null
  if ($LASTEXITCODE -eq 0) { break }
  Start-Sleep -Seconds 1
}

# Carrega variaveis do .env para a sessao atual
Get-Content ".env" | ForEach-Object {
  $line = $_.Trim()
  if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
    $parts = $line.Split("=", 2)
    [System.Environment]::SetEnvironmentVariable($parts[0].Trim(), $parts[1].Trim(), "Process")
  }
}

Write-Host "[3/5] Instalando dependências e compilando monorepo..."
pnpm install --config.dangerously-allow-all-builds=true
pnpm build

Write-Host "[4/5] Aplicando migrations e seed inicial (SEPLAG + SES)..."
pnpm db:migrate
pnpm db:seed

Write-Host "[5/5] Subindo API (:3001) e Web (:3000)..."
$apiProc = Start-Process -FilePath "node" -ArgumentList "apps/api/dist/main.js" -PassThru -NoNewWindow
$env:NODE_ENV = "production"
$webProc = Start-Process -FilePath "pnpm" -ArgumentList "--filter @sigbm/web start" -PassThru -NoNewWindow

try {
  for ($i = 0; $i -lt 30; $i++) {
    try {
      Invoke-WebRequest -Uri "http://localhost:3000/api/v1/health" -UseBasicParsing -TimeoutSec 2 *> $null
      break
    } catch {
      Start-Sleep -Seconds 1
    }
  }

  Write-Host @"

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

Pressione Ctrl+C para encerrar.
====================================================================
"@ -ForegroundColor Green

  Wait-Process -Id $apiProc.Id, $webProc.Id
} finally {
  if ($apiProc -and -not $apiProc.HasExited) { Stop-Process -Id $apiProc.Id -Force }
  if ($webProc -and -not $webProc.HasExited) { Stop-Process -Id $webProc.Id -Force }
}
