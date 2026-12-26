# AGENTS.md — Diretrizes Inegociáveis do SIGBM-RJ

Este documento define as regras arquiteturais, legais (Decreto Estadual RJ nº 49.289/2024, retificado em 18/09/2024) e de segurança que qualquer agente de engenharia de software DEVE obedecer estritamente ao desenvolver o **SIGBM-RJ (Sistema Integrado de Gestão de Bens Móveis do Estado do Rio de Janeiro)**.

---

## 1. Stack e Padrões de Engenharia
- **Monorepo:** `pnpm` workspaces + `Turborepo`.
- **Linguagem:** TypeScript 5.x com `strict: true` (proibido uso de `any` implícito ou explícito em regras de domínio).
- **Arquitetura:** Monólito Modular com DDD + Arquitetura Hexagonal (*Ports & Adapters*).
- **Backend:** NestJS + Zod/class-validator + OpenAPI + BullMQ (Redis).
- **Frontend:** Next.js (App Router) + Tailwind CSS + shadcn/ui + PWA Offline-First (IndexedDB) para o módulo de inventário.
- **Banco de Dados:** PostgreSQL 16+ com `UUIDv7` nas chaves primárias, `DECIMAL(15,2)` para valores monetários e **Row-Level Security (RLS)** obrigatório.
- **Storage:** MinIO / S3 compatível para PDFs, notas fiscais, laudos e fotos (com hash SHA-256).

---

## 2. Regras Inegociáveis de Segurança e Isolamento (Zero Trust)

1. **ZERO VIOLATIONS OF RLS (Multi-Tenancy):**
   - Toda tabela transacional ou de domínio DEVE conter `orgao_id` e `ug_id` (além de `ua_id` e `subunidade_id` quando aplicável).
   - Toda migration que cria uma nova tabela de domínio DEVE habilitar `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` e criar políticas RLS na mesma migration.
   - O contexto da transação DEVE ser injetado via `SET LOCAL app.current_orgao_id`, `app.current_ug_id`, `app.current_ua_id`, `app.current_subunidade_id` e `app.access_scope`.
   - Canais transversais (Vitrine Sislog, Transferência Externa, Alçada Governador, Auditoria CGE/TCE-RJ) devem usar views/endpoints dedicados com *Data Minimization* e log de acesso obrigatório.

2. **ZERO UI-ONLY SECURITY (Segregação de Funções — SoD):**
   - Toda regra de SoD e alçada DEVE ser imposta na camada de Domínio/Serviço e/ou constraints de Banco de Dados, e coberta por teste automatizado negativo:
     - **Movimentação (Art. 53):** `sender_user_id != receiver_user_id` (dupla custódia obrigatória).
     - **Comissões (Arts. 23, 59, 79):** Mínimo de 3 membros, pelo menos 1 com vínculo `EFETIVO`, ato `doerj_act_number` obrigatório, e bloqueio da inclusão do responsável patrimonial da unidade auditada/avaliada.
     - **Patrimônio × Contabilidade:** Papéis `GESTOR_BENS_MOVEIS` e `CONTABILIDADE_SETORIAL` são mutuamente exclusivos na mesma UG. Apenas a Contabilidade executa `CONTABIL_BAIXA_VIDA_UTIL` e `CONTABIL_BAIXA_DEFINITIVA`.
     - **Desfazimento (Maker-Checker):** 4 assinaturas distintas obrigatórias: Instauração (Gestor) -> Laudo (Comissão >= 3) -> Autorização (Titular UG ou Governador) -> Baixa Contábil (Contabilidade).
     - **Termo de Cautela (Art. 15):** Proibido para vínculos precários (`ESTAGIARIO`, `TERCEIRIZADO`, `TEMPORARIO`). Redirecionar automaticamente à `chefia_imediata_id`, salvo exceção de força maior justificada por escrito e aprovada pelo `GESTOR_BENS_MOVEIS`.
     - **Alçada Exclusiva do Governador (Arts. 73 §2º, 81 §1º, 93):** Doação a outros Poderes/entes federativos, Doação de Bens Culturais e Permissão de Uso devem rotear compulsoriamente para `GOVERNADOR`.
     - **Bens Particulares (Art. 94):** Saída exige registro simultâneo de anuência do proprietário + autorização do responsável patrimonial.

3. **TRILHA DE AUDITORIA IMUTÁVEL (Forensic Ledger):**
   - A tabela `audit_logs` é estritamente `APPEND-ONLY` (trigger PostgreSQL bloqueando `UPDATE` e `DELETE`).
   - Toda mutação de estado em ativos, termos, comissões, movimentações ou aprovações DEVE gravar `audit_logs` na mesma transação SQL, contendo `actor_id`, `role_at_time`, `unit_id`, `action`, `entity_type`, `entity_id`, `before_json`, `after_json`, `ip_address`, `sei_reference` e `entry_hash = SHA256(prev_hash || payload)`.

4. **PROTEÇÃO DE DADOS E APPSEC:**
   - Nunca expor `patrimonial_number` como ID de rota REST; usar sempre `UUIDv7`.
   - Validar *magic bytes* e tamanho de uploads (PDF, JPEG, PNG, WebP).
   - Zero segredos hardcoded no código; usar variáveis de ambiente validadas na inicialização.

---

## 3. Invariantes Legais do Decreto nº 49.289/2024

1. **NÚMERO PATRIMONIAL IMUTÁVEL E NÃO REUTILIZÁVEL (Art. 48):**
   - `patrimonial_number` é único por UG, sequencial, imutável e nunca pode ser reutilizado após baixa.
   - Bem baixado por furto/roubo/extravio que for recuperado DEVE gerar novo registro patrimonial com **novo** `patrimonial_number` e referência `parent_asset_id` ao registro antigo (Art. 64 §3º III).
   - É PROIBIDO distribuir bem móvel para uso antes da conclusão da incorporação e identificação patrimonial (Art. 48 §3º).

2. **PRAZOS EM DIAS CORRIDOS (Art. 97):**
   - Todos os timers e SLAs (30 dias, 90 dias, 12 meses) são contados estritamente em **dias corridos** via serviço centralizado.
   - **Vitrine Sislog (Art. 84 §1º):** Trava dura impedindo avançar desfazimento para venda/doação externa/descarte antes de 30 dias corridos de publicação (exceto bens `IRRECUPERAVEL` ou doação entidade <-> órgão de vinculação).
   - **Conta Transitória (Art. 83 §§1º-2º):** Ao atingir 12 meses após Baixa de Vida Útil sem Baixa Definitiva, interromper automaticamente o processo de desfazimento e transicionar o bem para `REAVALIACAO_OBRIGATORIA` com retorno à conta de origem.

3. **REGRAS DE CLASSIFICAÇÃO E CONTABILIDADE:**
   - **Conservação (Art. 20):** Impedir `EXCELENTE` para bens com mais de 1 ano de aquisição.
   - **Regra dos 50% (Art. 21):** Se `orcamento_recuperacao > 0.50 * valor_mercado_estimado`, classificar obrigatoriamente como `IRRECUPERAVEL`; se `<= 50%`, `RECUPERAVEL`.
   - **Depreciação (Arts. 44, 49, 83):** Inicia quando o bem fica disponível para uso; depreciação separada por componente em bens incorporados a imóveis; cessa imediatamente na Baixa de Vida Útil.
   - **Imóvel Alugado (Art. 45 §único):** Bens como divisórias/cortinas/persianas em unidades com `is_rented_property = true` exigem incorporação patrimonial obrigatória.
   - **Ano Eleitoral (Art. 73 §3º):** Bloquear doações externas sujeitas à vedação eleitoral sem parecer jurídico anexado.

---

## 4. Protocolo de Execução para o Agente
- **Adapters Externos:** Toda integração (`SeiRjPort`, `SiafeContabilidadePort`, `SigrhAuthPort`, `DoerjPort`) DEVE ter um `MockAdapter` funcional para execução 100% local e em CI.
- **Entrega Incremental:** Execute estritamente uma Fase do `PLAN.md` por vez.
- **Definition of Done (DoD) por Fase:** Não avance para a fase seguinte sem que todos os comandos passem sem erros:
  1. `pnpm typecheck`
  2. `pnpm lint`
  3. `pnpm test` (unitários + testes negativos de RLS e SoD)
  4. Atualização dos checkboxes concluídos no `PLAN.md`.