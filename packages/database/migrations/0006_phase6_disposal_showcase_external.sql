-- SIGBM-RJ — Fase 6: Desfazimento, Vitrine Estadual Sislog, Transferência Externa, Cessão, Permissão e Bens Particulares

-- 1. disposal_processes (Maker-Checker 4 assinaturas: Arts. 78-87)
CREATE TABLE IF NOT EXISTS disposal_processes (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  asset_id uuid NOT NULL REFERENCES assets(id),
  destination text NOT NULL CHECK (
    destination IN (
      'DOACAO_INTERNA_ORGAO_VINCULACAO','DOACAO_OUTRO_PODER_ENTE','DOACAO_BEM_CULTURAL',
      'DOACAO_EXTERNA_SOCIAL','PERMUTA','VENDA_LEILAO','DESCARTE_SUCATA','INUTILIZACAO'
    )
  ),
  is_emergency_art87 boolean NOT NULL DEFAULT false,
  requires_governor boolean NOT NULL DEFAULT false,
  estimated_market_value numeric(15,2),
  recovery_quote numeric(15,2),
  inservible_subtype text CHECK (
    inservible_subtype IN ('DESUSO_OCIOSO','OBSOLETO','RECUPERAVEL','ANTIECONOMICO','IRRECUPERAVEL')
  ),
  status text NOT NULL DEFAULT 'INSTAURADO' CHECK (
    status IN (
      'INSTAURADO','LAUDADO','AGUARDANDO_AUTORIZACAO_GOVERNADOR','AUTORIZADO',
      'BAIXA_VIDA_UTIL_CONTA_TRANSITORIA','PUBLICADO_VITRINE_SISLOG',
      'BAIXADO_DEFINITIVO','BAIXADO_EMERGENCIAL_RISCO','INTERROMPIDO_REAVALIACAO'
    )
  ),
  initiated_by_user_id uuid NOT NULL REFERENCES users(id),
  commission_id uuid REFERENCES commissions(id),
  lauded_at timestamptz,
  asjur_opinion_doc_id uuid REFERENCES document_uploads(id),
  election_legal_opinion_doc_id uuid REFERENCES document_uploads(id),
  authorized_by_user_id uuid REFERENCES users(id),
  authorized_by_role text,
  authorized_at timestamptz,
  transitory_account_by_user_id uuid REFERENCES users(id),
  transitory_account_at timestamptz,
  transitory_reversal_due_date date,
  showcase_published_at timestamptz,
  useful_parts_removed boolean NOT NULL DEFAULT false,
  patrimonial_tag_removed boolean NOT NULL DEFAULT false,
  cnorp_number text,
  inutilization_term_signed boolean NOT NULL DEFAULT false,
  recipient_is_public_entity boolean,
  definitive_writeoff_by_user_id uuid REFERENCES users(id),
  definitive_writeoff_at timestamptz,
  sei_process_number text,
  pdf_sha256_hash text,
  verification_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE disposal_processes ENABLE ROW LEVEL SECURITY;
ALTER TABLE disposal_processes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS disposal_policy ON disposal_processes;
CREATE POLICY disposal_policy ON disposal_processes
  FOR ALL
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  )
  WITH CHECK (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 2. sislog_showcase_listings (Vitrine Estadual de Inservíveis — canal transversal 30d: Art. 84)
CREATE TABLE IF NOT EXISTS sislog_showcase_listings (
  id uuid PRIMARY KEY,
  disposal_process_id uuid NOT NULL REFERENCES disposal_processes(id),
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  asset_id uuid NOT NULL REFERENCES assets(id),
  patrimonial_number text NOT NULL,
  public_description text NOT NULL,
  conservation_state text NOT NULL,
  inservible_subtype text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  min_release_date date NOT NULL,
  status text NOT NULL DEFAULT 'PUBLICADO' CHECK (status IN ('PUBLICADO','INTERESSE_MANIFESTADO','ENCERRADO')),
  interested_orgao_id uuid,
  interested_ug_id uuid,
  interested_user_id uuid,
  interest_notes text,
  interest_expressed_at timestamptz
);

ALTER TABLE sislog_showcase_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE sislog_showcase_listings FORCE ROW LEVEL SECURITY;
-- Cross-tenant READ allowed for authenticated state agencies (Data Minimization — Art. 84)
DROP POLICY IF EXISTS showcase_read ON sislog_showcase_listings;
CREATE POLICY showcase_read ON sislog_showcase_listings
  FOR SELECT
  USING (app_current_scope() <> 'DENY');
DROP POLICY IF EXISTS showcase_insert ON sislog_showcase_listings;
CREATE POLICY showcase_insert ON sislog_showcase_listings
  FOR INSERT
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );
DROP POLICY IF EXISTS showcase_update ON sislog_showcase_listings;
CREATE POLICY showcase_update ON sislog_showcase_listings
  FOR UPDATE
  USING (app_current_scope() <> 'DENY');

-- 3. external_transfers (Arts. 65-67: SLA 90 dias corridos)
CREATE TABLE IF NOT EXISTS external_transfers (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  destination_orgao_id uuid NOT NULL,
  destination_ug_id uuid NOT NULL,
  asset_id uuid NOT NULL REFERENCES assets(id),
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'INSTAURADA' CHECK (
    status IN ('INSTAURADA','ACEITA_DESTINO','BAIXADA_TRANSFERENCIA','CANCELADA')
  ),
  authorized_by_user_id uuid NOT NULL REFERENCES users(id),
  accounted_by_user_id uuid REFERENCES users(id),
  sei_process_number text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE external_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_transfers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ext_transfer_policy ON external_transfers;
CREATE POLICY ext_transfer_policy ON external_transfers
  FOR ALL
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
    OR (destination_orgao_id = app_current_orgao_id() AND destination_ug_id = app_current_ug_id())
  )
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 4. cessions (Arts. 88-90: limitada à vida útil exceto obras de arte)
CREATE TABLE IF NOT EXISTS cessions (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  asset_id uuid NOT NULL REFERENCES assets(id),
  grantee_name text NOT NULL,
  duration_months integer NOT NULL CHECK (duration_months > 0),
  start_date date NOT NULL,
  end_date date NOT NULL,
  is_art_work_exception boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'ATIVA' CHECK (status IN ('ATIVA','DEVOLVIDA')),
  authorized_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE cessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE cessions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cessions_policy ON cessions;
CREATE POLICY cessions_policy ON cessions
  FOR ALL
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  )
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 5. usage_permissions (Arts. 91-93: alçada exclusiva do Governador)
CREATE TABLE IF NOT EXISTS usage_permissions (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  asset_id uuid NOT NULL REFERENCES assets(id),
  permittee_name text NOT NULL,
  purpose text NOT NULL,
  status text NOT NULL DEFAULT 'AGUARDANDO_AUTORIZACAO_GOVERNADOR' CHECK (
    status IN ('AGUARDANDO_AUTORIZACAO_GOVERNADOR','APROVADA','REVOGADA')
  ),
  requested_by_user_id uuid NOT NULL REFERENCES users(id),
  approved_by_governor_id uuid REFERENCES users(id),
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE usage_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_permissions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS usage_perm_policy ON usage_permissions;
CREATE POLICY usage_perm_policy ON usage_permissions
  FOR ALL
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  )
  WITH CHECK (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 6. private_assets (Art. 94: dupla anuência na saída)
CREATE TABLE IF NOT EXISTS private_assets (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  owner_name text NOT NULL,
  owner_cpf_encrypted text NOT NULL,
  owner_cpf_masked text NOT NULL,
  description text NOT NULL,
  entry_at timestamptz NOT NULL DEFAULT now(),
  exit_owner_consent boolean NOT NULL DEFAULT false,
  exit_manager_authorization boolean NOT NULL DEFAULT false,
  exit_authorized_by_user_id uuid REFERENCES users(id),
  status text NOT NULL DEFAULT 'EM_GUARDA' CHECK (status IN ('EM_GUARDA','SAIDA_AUTORIZADA')),
  exited_at timestamptz
);

ALTER TABLE private_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_assets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS private_assets_policy ON private_assets;
CREATE POLICY private_assets_policy ON private_assets
  FOR ALL
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  )
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 7. Controlled Cross-Tenant Views (Data Minimization)
CREATE OR REPLACE VIEW v_sislog_showcase AS
SELECT
  id,
  disposal_process_id,
  patrimonial_number,
  public_description,
  conservation_state,
  inservible_subtype,
  published_at,
  min_release_date,
  status,
  interested_orgao_id,
  interested_ug_id
FROM sislog_showcase_listings;

CREATE OR REPLACE VIEW v_external_transfer_lots AS
SELECT
  id,
  orgao_id,
  ug_id,
  destination_orgao_id,
  destination_ug_id,
  asset_id,
  due_date,
  status
FROM external_transfers;

CREATE OR REPLACE VIEW v_governor_queue AS
SELECT id, 'DESFAZIMENTO' AS item_type, orgao_id, ug_id, asset_id, status, created_at
FROM disposal_processes
WHERE status = 'AGUARDANDO_AUTORIZACAO_GOVERNADOR'
UNION ALL
SELECT id, 'PERMISSAO_USO' AS item_type, orgao_id, ug_id, asset_id, status, created_at
FROM usage_permissions
WHERE status = 'AGUARDANDO_AUTORIZACAO_GOVERNADOR';

GRANT SELECT, INSERT, UPDATE ON disposal_processes, sislog_showcase_listings, external_transfers, cessions, usage_permissions, private_assets TO sigbm_app;
GRANT SELECT ON v_sislog_showcase, v_external_transfer_lots, v_governor_queue TO sigbm_app;
REVOKE DELETE, TRUNCATE ON disposal_processes, sislog_showcase_listings, external_transfers, cessions, usage_permissions, private_assets FROM sigbm_app;
