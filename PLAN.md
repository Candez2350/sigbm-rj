# PLAN.md — Plano Diretor de Implementação do SIGBM-RJ

**Base Normativa:** Decreto Estadual RJ nº 49.289, de 17 de setembro de 2024 (retificado em 18/09/2024).  
**Objetivo:** Construir um sistema completo, seguro e auditável para gestão de todos os bens móveis das Secretarias de Estado e entidades do Poder Executivo do Rio de Janeiro.

---

## Estrutura do Monorepo
```text
sigbm-rj/
├── AGENTS.md
├── PLAN.md
├── docker-compose.yml
├── packages/
│   ├── domain/          # Entidades, Máquinas de Estado, Regras do Decreto 49.289/24
│   ├── database/        # Schema, Migrations SQL, Políticas RLS, Triggers de Auditoria
│   ├── contracts/       # Schemas Zod e DTOs compartilhados (API <-> Web)
│   └── pdf-templates/   # Geradores de Termos oficiais em PDF/A com hash SHA-256
├── apps/
│   ├── api/             # NestJS + Adapters (SEI, SIAFE, DOERJ, SIGRH) + BullMQ Workers
│   └── web/             # Next.js App Router + Dashboards + PWA Coletor Offline
└── tests/
    ├── security-rls/    # Testes automatizados de isolamento multi-tenant e SoD
    └── e2e/             # Fluxos ponta a ponta (Playwright)
```

---

## Fase 1 — Fundação, Banco Multi-Tenant (RLS), Identidade e Motor de SoD
**Objetivo:** Garantir a base arquitetural, isolamento físico de dados por Secretaria/UG/UA/Subunidade, gestão de papéis/comissões e trilha de auditoria imutável.

- [x] Inicializar monorepo (`pnpm` + `Turborepo`) com TypeScript estrito, ESLint, Prettier e Vitest.
- [x] Criar `docker-compose.yml` com PostgreSQL 16, Redis, MinIO e Mailpit.
- [x] Modelar e migrar tabelas de governança em `packages/database`:
  - [x] `organizational_units` (`SISLOG | ORGAO | UG | UA | SUBUNIDADE | LOCALIDADE`, `has_structured_asset_sector`, `is_rented_property`).
  - [x] `users` (com `employment_type`: `EFETIVO | COMISSIONADO | TEMPORARIO | TERCEIRIZADO | ESTAGIARIO` e `immediate_supervisor_id`).
  - [x] `role_assignments` (14 papéis do Decreto, `is_substitute`, `doerj_act_number`, `valid_from`, `valid_until`).
  - [x] `commissions` e `commission_members` (`INVENTARIO | DESFAZIMENTO | AVALIACAO`, `PERMANENTE | TEMPORARIA`, `doerj_act_number`).
  - [x] `audit_logs` (append-only com trigger bloqueando `UPDATE`/`DELETE` e hash encadeado `SHA-256`).
- [x] Implementar políticas **PostgreSQL RLS** em todas as tabelas com injeção de contexto transacional (`SET LOCAL`).
- [x] Implementar `SigrhAuthPort` + `MockAdapter` com fluxo OIDC, MFA (TOTP) e *step-up authentication* para atos críticos.
- [x] Implementar motor de validação de Comissões (mínimo 3 membros, >= 1 efetivo, ato DOERJ, bloqueio do responsável patrimonial da unidade-alvo) e herança transitória da UG (Art. 99).
- [x] Implementar `tests/security-rls`: provar isolamento entre duas UGs distintas, imutabilidade de `audit_logs` e bloqueio de comissões inválidas.

---

## Fase 2 — Ingresso, Triagem Normativa e Incorporação
**Objetivo:** Digitalizar as 12 modalidades de ingresso, triagem consumo/baixo valor, formação do custo de aquisição e tombamento sequencial não reutilizável.

- [x] Modelar e migrar `asset_entries`, `assets`, `asset_lifecycle_events` e `simplified_charge_items` (Relação-Carga) com políticas RLS.
- [x] Implementar as 12 modalidades de ingresso (Art. 25): Compra, Convênio, Contrato, Transferência, Doação, Adjudicação, Dação em Pagamento, Produção/Fabricação/Reaproveitamento (planilha de custos), Apreensão, Procriação (semoventes), Permuta e Achados.
- [x] Implementar fluxo de 3 etapas do ingresso (Art. 37): Recebimento -> Vistoria (técnico/comissão se complexidade alta) -> Aceitação.
- [x] Implementar Wizard de Triagem Obrigatória:
  - [x] 5 parâmetros de Material de Consumo (Art. 2º).
  - [x] Regra de Baixo Valor Monetário + relevância da UG (Art. 3º — apenas novas aquisições, validação escrita no SEI-RJ pelo Gestor).
  - [x] Regra de bens em imóveis alugados (`is_rented_property = true` -> incorporação obrigatória, Art. 45 §único).
  - [x] Controle separado para Convênios/Contratos com período de carência (se > 1 ano, exige reavaliação antes da incorporação — Art. 27).
- [x] Implementar cálculo automático do valor de aquisição (Art. 42) e cadastro analítico individualizado (Art. 47).
- [x] Implementar gerador de `patrimonial_number` sequencial, único por UG e estritamente não reutilizável (Art. 48) + gerador de etiquetas QR Code/código de barras.
- [x] Implementar trava dura bloqueando distribuição de bem antes da incorporação e identificação (Art. 48 §3º).
- [x] Implementar workers BullMQ de SLA em dias corridos: 90 dias no almoxarifado (Art. 38) e notificação em 30 dias para aquisições de UA/Subunidade (Art. 41).

---

## Fase 3 — Movimentação, Termo de Cautela e Transferência de Responsabilidade
**Objetivo:** Controlar a custódia interna com dupla assinatura, termos de cautela para uso exclusivo e desligamentos com Certidão de Nada Consta.

- [x] Modelar e migrar `movements`, `cautelas`, `responsibility_transfers` e `clearance_certificates` (Nada Consta) com RLS.
- [x] Implementar Distribuição Inicial e Remanejamento com trava SoD `sender_user_id != receiver_user_id` e aceite eletrônico obrigatório (Art. 53).
- [x] Implementar worker de ciência obrigatória ao Gestor em até 30 dias corridos para remanejamentos entre UAs/Subunidades (Art. 53 §único).
- [x] Implementar Termo de Cautela para bens de uso exclusivo (Art. 14) com trava dura para vínculos precários (`ESTAGIARIO`, `TERCEIRIZADO`, `TEMPORARIO`) redirecionando à chefia imediata, salvo exceção de força maior aprovada pelo Gestor (Art. 15).
- [x] Implementar fluxo de Transferência de Responsabilidade (Art. 10) e Desligamento de Agente/Encarregado (30 dias + Nada Consta para o RH — Art. 11) e Exoneração de Gestor (30 dias + Inventário de Transferência + Nada Consta — Art. 12), com suporte a Substituto Eventual.
- [x] Implementar geração de PDF/A com hash SHA-256 e QR Code de validação em `packages/pdf-templates` + integração via `SeiRjPort` (`MockAdapter`).

---

## Fase 4 — Inventário (Web + PWA Coletor Offline) e Sinistros
**Objetivo:** Permitir levantamentos físicos confiáveis (inclusive offline), consolidação multiunidade e apuração formal de extravios/sinistros.

- [x] Modelar e migrar `inventories`, `inventory_items` e `incident_reports` (sinistros/extravios/óbito de semovente) com RLS.
- [x] Implementar os 5 tipos de inventário (Art. 56): Inicial, Anual (referência 31/12), Transferência de Responsabilidade, Eventual e Extinção.
- [x] Construir módulo **PWA Coletor Offline** no Next.js (IndexedDB + sincronização) com leitura de QR Code/código de barras, classificação de Conservação (Art. 20 — bloqueando `EXCELENTE` > 1 ano) e Condição Funcional (Art. 21), além de captura fotográfica.
- [x] Implementar importação de relatório de terceirizada contratada integrado ao relatório final da Comissão (Art. 60) e consolidação de UAs/Subunidades pelo Gestor (Art. 61).
- [x] Implementar geração do Termo de Inventário com os 10 campos mínimos obrigatórios (Art. 57) e subtotais por unidade/subunidade (Art. 59).
- [x] Implementar detecção automática de **Achados** (envia para avaliação/incorporação — Art. 36) e **Extraviados** (não localizados sem justificativa aceita -> gera ocorrência e encaminha à Corregedoria via `SeiRjPort` — Arts. 62 e 64 §3º).
- [x] Implementar baixa por óbito de semovente (laudo veterinário obrigatório) e fluxo de reincorporação de bem recuperado com **novo** `patrimonial_number` e vínculo `parent_asset_id`.

---

## Fase 5 — Motor Contábil, Depreciação, Reavaliação e Prestação de Contas
**Objetivo:** Garantir aderência às Normas Brasileiras de Contabilidade e ao Órgão Central de Contabilidade do ERJ.

- [x] Modelar e migrar `depreciation_runs`, `valuation_adjustments`, `monthly_accounting_closures` com RLS e exclusividade do papel `CONTABILIDADE_SETORIAL`.
- [x] Implementar motor mensal de depreciação (BullMQ):
  - [x] Início na data `available_for_use_at` (Art. 49).
  - [x] Depreciação separada por componente para bens incorporados a imóveis (Art. 44 §único).
  - [x] Parada imediata da depreciação na Baixa de Vida Útil (Art. 83).
- [x] Implementar regra de acréscimo de valor por peças de recomposição (Art. 43: aumenta vida útil/capacidade E custo nova peça > valor líquido contábil da substituída).
- [x] Implementar fluxos de Avaliação, Reavaliação e Redução ao Valor Recuperável (*Impairment*) vinculados à Comissão competente (Arts. 23-24).
- [x] Implementar conciliação físico-contábil mensal e geração do pacote de Prestação de Contas via `SiafeContabilidadePort` (`MockAdapter`).

---

## Fase 6 — Desfazimento, Vitrine Sislog, Transferência Externa, Cessão, Permissão e Bens Particulares
**Objetivo:** Cobrir integralmente o fim de vida útil, reaproveitamento estadual e movimentações externas.

- [ ] Modelar e migrar `disposal_processes`, `sislog_showcase_listings`, `external_transfers`, `cessions`, `usage_permissions` e `private_assets` com RLS.
- [ ] Implementar workflow de Desfazimento com 4 assinaturas distintas (SoD):
  1. Instauração pelo Gestor (ou solicitação de Agente/Encarregado — Art. 78).
  2. Laudo da Comissão de Vistoria aplicando a **regra dos 50%** (Art. 21) e Termo de Vistoria e Baixa de Vida Útil (Art. 80).
  3. Autorização pelo Titular da UG (ou Governador para bens culturais / doações incisos IV-V) + envio facultativo à Assessoria Jurídica (Arts. 81-82).
  4. Registro de Baixa de Vida Útil pela Contabilidade (conta transitória + cessa depreciação + **timer de 12 meses** — Art. 83).
- [ ] Implementar **Vitrine Estadual de Inservíveis (Sislog)** (Art. 84) com trava dura de **30 dias corridos** (dispensada para irrecuperáveis e doação entidade <-> órgão de vinculação) e registro de manifestação de interesse.
- [ ] Implementar reversão automática se atingir 12 meses na conta transitória sem baixa definitiva (interrompe desfazimento -> `REAVALIACAO_OBRIGATORIA` -> retorna à conta de origem — Art. 83 §2º).
- [ ] Implementar Alienações (Doação com trava de ano eleitoral Art. 73 §3º, Permuta exclusiva entre órgãos públicos Art. 74, Venda/Leilão Lei 14.133/2021 Art. 75), Descarte/Inutilização (checklist de peças aproveitáveis, retirada de plaqueta, CNORP para resíduos perigosos, Termo de Inutilização — Arts. 70, 76, 77) e Baixa Definitiva pela Contabilidade (Art. 86).
- [ ] Implementar Baixa Emergencial por risco grave à saúde/ambiente/integridade (Art. 87).
- [ ] Implementar Transferência Externa entre órgãos da Administração Direta com SLA de 90 dias (Arts. 65-67), Cessão de Uso limitada à vida útil exceto obras de arte (Arts. 88-90), Permissão de Uso com alçada exclusiva do Governador (Arts. 91-93) e controle de Bens Particulares com dupla anuência na saída (Art. 94).

---

## Fase 7 — Painéis Gerenciais, Auditoria CGE/TCE e Hardening Final
**Objetivo:** Finalizar observabilidade, portal de controle externo e validação de segurança ponta a ponta.

- [ ] Construir Dashboards por perfil (Gestor/Titular da UG, Órgão Central do Sislog e Portal `READ_ONLY` para CGE/AGE e TCE-RJ com exportação de trilha de auditoria e verificação da cadeia de hashes).
- [ ] Implementar suíte E2E completa (Playwright) cobrindo: Ingresso -> Incorporação -> Distribuição -> Cautela -> Inventário -> Desfazimento -> Vitrine 30d -> Baixa Definitiva.
- [ ] Configurar pipeline CI/CD com `typecheck`, `lint`, `tests/security-rls`, SAST (Semgrep), SCA (Trivy) e Gitleaks.
- [ ] Revisar cabeçalhos HTTP de segurança (`CSP`, `HSTS`, `X-Content-Type-Options`), rate limiting e documentação OpenAPI/Runbooks de deploy.