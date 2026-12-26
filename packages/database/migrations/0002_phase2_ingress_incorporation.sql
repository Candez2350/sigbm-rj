-- SIGBM-RJ — Fase 2: Ingresso, Triagem Normativa, Incorporação e SLA (Arts. 2º, 3º, 25, 27, 37, 38, 41, 42, 44, 45, 47, 48)

-- 1. Sequenciador patrimonial único por UG (FOR UPDATE atômico, estritamente crescente)
CREATE TABLE IF NOT EXISTS ug_patrimonial_sequences (
  ug_id uuid PRIMARY KEY REFERENCES organizational_units(id),
  orgao_id uuid NOT NULL,
  ug_code text NOT NULL,
  last_number bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE ug_patrimonial_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE ug_patrimonial_sequences FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ug_seq_policy ON ug_patrimonial_sequences;
CREATE POLICY ug_seq_policy ON ug_patrimonial_sequences
  FOR ALL
  USING (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  )
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 2. Metadados de uploads (Object Storage S3/MinIO + ClamAV + SHA-256)
CREATE TABLE IF NOT EXISTS document_uploads (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  original_filename text NOT NULL,
  mime_type text NOT NULL CHECK (mime_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  sha256_hash text NOT NULL,
  object_key text NOT NULL,
  virus_scan_status text NOT NULL DEFAULT 'CLEAN' CHECK (virus_scan_status IN ('PENDING','CLEAN','INFECTED')),
  uploaded_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE document_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_uploads FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS doc_uploads_read ON document_uploads;
CREATE POLICY doc_uploads_read ON document_uploads
  FOR SELECT
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );
DROP POLICY IF EXISTS doc_uploads_write ON document_uploads;
CREATE POLICY doc_uploads_write ON document_uploads
  FOR INSERT
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 3. asset_entries (12 modalidades do Art. 25 + 3 etapas do Art. 37)
CREATE TABLE IF NOT EXISTS asset_entries (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  modality text NOT NULL CHECK (
    modality IN (
      'COMPRA','CONVENIO','CONTRATO','TRANSFERENCIA','DOACAO','ADJUDICACAO',
      'DACAO_EM_PAGAMENTO','PRODUCAO_PROPRIA_REAPROVEITAMENTO','APREENSAO',
      'PROCRIACAO','PERMUTA','ACHADOS'
    )
  ),
  complexity text NOT NULL DEFAULT 'BAIXA' CHECK (complexity IN ('BAIXA','MEDIA','ALTA')),
  description text NOT NULL,
  category_name text,
  sei_process_number text,
  invoice_number text,
  acquired_by_unit_id uuid REFERENCES organizational_units(id),
  has_grace_period boolean NOT NULL DEFAULT false,
  grace_period_start_date date,
  grace_period_end_date date,
  requires_reevaluation boolean NOT NULL DEFAULT false,
  cost_sheet_doc_id uuid REFERENCES document_uploads(id),
  warranty_expires_at date,
  insurance_policy_data jsonb,
  triage_outcome text CHECK (
    triage_outcome IN (
      'CONSUMO_RECLASSIFICADO','RELACAO_CARGA_SIMPLIFICADA',
      'CONTROLE_SEPARADO_CARENCIA','INCORPORACAO_PATRIMONIAL'
    )
  ),
  triage_details jsonb,
  stage text NOT NULL DEFAULT 'RECEBIDO' CHECK (
    stage IN ('RECEBIDO','VISTORIADO','ACEITO','REJEITADO','CONSUMO','RELACAO_CARGA')
  ),
  received_by_user_id uuid NOT NULL REFERENCES users(id),
  received_at timestamptz NOT NULL DEFAULT now(),
  inspected_by_user_id uuid REFERENCES users(id),
  inspection_commission_id uuid REFERENCES commissions(id),
  inspected_at timestamptz,
  accepted_by_user_id uuid REFERENCES users(id),
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE asset_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE asset_entries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS asset_entries_read ON asset_entries;
CREATE POLICY asset_entries_read ON asset_entries
  FOR SELECT
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );
DROP POLICY IF EXISTS asset_entries_write ON asset_entries;
CREATE POLICY asset_entries_write ON asset_entries
  FOR ALL
  USING (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  )
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 4. assets (Cadastro Analítico Individualizado — Arts. 42, 44, 47, 48, 49)
CREATE TABLE IF NOT EXISTS assets (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  current_unit_id uuid NOT NULL REFERENCES organizational_units(id),
  physical_location_id uuid REFERENCES organizational_units(id),
  entry_id uuid REFERENCES asset_entries(id),
  parent_asset_id uuid REFERENCES assets(id),
  patrimonial_number text,
  is_identified boolean NOT NULL DEFAULT false,
  control_regime text NOT NULL CHECK (
    control_regime IN (
      'PATRIMONIAL_INDIVIDUAL','RELACAO_CARGA_SIMPLIFICADA',
      'CARENCIA_CONVENIO','INCORPORADO_IMOVEL_COMPONENTE'
    )
  ),
  identification_method text CHECK (
    identification_method IN (
      'PLAQUETA','ETIQUETA_QRCODE','GRAVACAO_MECANICA','PIROGRAFICA','FACULTATIVA_EXCECAO'
    )
  ),
  is_cultural_asset boolean NOT NULL DEFAULT false,
  is_livestock boolean NOT NULL DEFAULT false,
  is_exclusive_use boolean NOT NULL DEFAULT false,
  is_art_work boolean NOT NULL DEFAULT false,
  is_hazardous_waste boolean NOT NULL DEFAULT false,
  requires_inutilization_term boolean NOT NULL DEFAULT false,
  description text NOT NULL,
  measurements text,
  color text,
  material text,
  brand text,
  model text,
  serial_number text,
  expense_nature text,
  accounting_account text,
  purchase_price numeric(15,2) NOT NULL DEFAULT 0.00,
  non_recoverable_taxes numeric(15,2) NOT NULL DEFAULT 0.00,
  discounts numeric(15,2) NOT NULL DEFAULT 0.00,
  direct_setup_costs numeric(15,2) NOT NULL DEFAULT 0.00,
  dismantling_obligation_cost numeric(15,2) NOT NULL DEFAULT 0.00,
  acquisition_value numeric(15,2) NOT NULL DEFAULT 0.00,
  revaluation_adjustment numeric(15,2) NOT NULL DEFAULT 0.00,
  accumulated_depreciation numeric(15,2) NOT NULL DEFAULT 0.00,
  impairment_loss numeric(15,2) NOT NULL DEFAULT 0.00,
  net_book_value numeric(15,2) NOT NULL DEFAULT 0.00,
  useful_life_months integer NOT NULL DEFAULT 120 CHECK (useful_life_months > 0),
  residual_value numeric(15,2) NOT NULL DEFAULT 0.00,
  acquired_at date NOT NULL DEFAULT current_date,
  available_for_use_at date,
  conservation_state text NOT NULL DEFAULT 'EXCELENTE' CHECK (
    conservation_state IN ('EXCELENTE','BOM','REGULAR','PESSIMO')
  ),
  functional_condition text NOT NULL DEFAULT 'ARMAZENADO' CHECK (
    functional_condition IN ('EM_USO','ARMAZENADO','INSERVIVEL')
  ),
  inservible_subtype text CHECK (
    inservible_subtype IN ('DESUSO_OCIOSO','OBSOLETO','RECUPERAVEL','ANTIECONOMICO','IRRECUPERAVEL')
  ),
  status text NOT NULL DEFAULT 'ALMOXARIFADO_AGUARDANDO_INCORPORACAO' CHECK (
    status IN (
      'INGRESSO_RECEBIDO','ALMOXARIFADO_AGUARDANDO_INCORPORACAO','CONTROLE_SEPARADO_CARENCIA',
      'INCORPORADO_ARMAZENADO','EM_USO','EM_TRANSITO_INTERNO','EM_USO_CAUTELADO',
      'CEDIDO_TERCEIRO','PERMITIDO_USO_PRIVADO','EM_TRANSFERENCIA_EXTERNA','BAIXADO_TRANSFERENCIA',
      'EM_APURACAO_SINISTRO','BAIXADO_SINISTRO','BAIXADO_EMERGENCIAL_RISCO',
      'EM_DESFAZIMENTO_VISTORIA','BAIXA_VIDA_UTIL_CONTA_TRANSITORIA','PUBLICADO_VITRINE_SISLOG',
      'REAVALIACAO_OBRIGATORIA','BAIXADO_DEFINITIVO','BAIXADO_OBITO_SEMOVENTE'
    )
  ),
  qr_code_payload text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_assets_ug_patrimonial_number UNIQUE (ug_id, patrimonial_number)
);

CREATE INDEX IF NOT EXISTS idx_assets_tenant_status ON assets(orgao_id, ug_id, status);
CREATE INDEX IF NOT EXISTS idx_assets_parent ON assets(parent_asset_id);

-- Immutable patrimonial_number trigger & no physical deletion (Art. 48)
CREATE OR REPLACE FUNCTION prevent_patrimonial_number_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ASSET_DELETE_FORBIDDEN: bens patrimoniais jamais podem ser excluidos fisicamente (Art. 48).'
      USING ERRCODE = '55000';
  END IF;

  IF OLD.patrimonial_number IS NOT NULL AND NEW.patrimonial_number IS DISTINCT FROM OLD.patrimonial_number THEN
    RAISE EXCEPTION 'PATRIMONIAL_NUMBER_IMMUTABLE: o numero patrimonial % e imutavel e nao reutilizavel (Art. 48).', OLD.patrimonial_number
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IN ('EM_USO','EM_TRANSITO_INTERNO','EM_USO_CAUTELADO')
     AND (NEW.patrimonial_number IS NULL OR NEW.is_identified = false) THEN
    RAISE EXCEPTION 'ASSET_NOT_IDENTIFIED_ART48: proibido distribuir bem antes da incorporacao e identificacao patrimonial (Art. 48 §3º).'
      USING ERRCODE = '23514';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_assets_patrimonial_guard ON assets;
CREATE TRIGGER trg_assets_patrimonial_guard
  BEFORE UPDATE OR DELETE ON assets
  FOR EACH ROW
  EXECUTE FUNCTION prevent_patrimonial_number_mutation();

-- Also guard INSERT directly into EM_USO without identification
CREATE OR REPLACE FUNCTION guard_asset_insert_identified() RETURNS trigger AS $$
BEGIN
  IF NEW.status IN ('EM_USO','EM_TRANSITO_INTERNO','EM_USO_CAUTELADO')
     AND (NEW.patrimonial_number IS NULL OR NEW.is_identified = false) THEN
    RAISE EXCEPTION 'ASSET_NOT_IDENTIFIED_ART48: proibido inserir bem em uso sem tombamento e identificacao (Art. 48 §3º).'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_assets_insert_guard ON assets;
CREATE TRIGGER trg_assets_insert_guard
  BEFORE INSERT ON assets
  FOR EACH ROW
  EXECUTE FUNCTION guard_asset_insert_identified();

ALTER TABLE assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS assets_read ON assets;
CREATE POLICY assets_read ON assets
  FOR SELECT
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );
DROP POLICY IF EXISTS assets_write ON assets;
CREATE POLICY assets_write ON assets
  FOR INSERT
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );
DROP POLICY IF EXISTS assets_update ON assets;
CREATE POLICY assets_update ON assets
  FOR UPDATE
  USING (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  )
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 5. asset_lifecycle_events (append-only por ativo)
CREATE TABLE IF NOT EXISTS asset_lifecycle_events (
  id uuid PRIMARY KEY,
  asset_id uuid NOT NULL REFERENCES assets(id),
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  event_type text NOT NULL,
  from_status text,
  to_status text,
  actor_id uuid NOT NULL REFERENCES users(id),
  payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE asset_lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE asset_lifecycle_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS asset_events_read ON asset_lifecycle_events;
CREATE POLICY asset_events_read ON asset_lifecycle_events
  FOR SELECT
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );
DROP POLICY IF EXISTS asset_events_insert ON asset_lifecycle_events;
CREATE POLICY asset_events_insert ON asset_lifecycle_events
  FOR INSERT
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 6. simplified_charge_items (Relação-Carga — Arts. 3º §2º e 45)
CREATE TABLE IF NOT EXISTS simplified_charge_items (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  entry_id uuid REFERENCES asset_entries(id),
  description text NOT NULL,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_value numeric(15,2) NOT NULL,
  sei_validation_ref text NOT NULL,
  validated_by_user_id uuid NOT NULL REFERENCES users(id),
  responsible_user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE simplified_charge_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE simplified_charge_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS simplified_charge_policy ON simplified_charge_items;
CREATE POLICY simplified_charge_policy ON simplified_charge_items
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

-- 7. sla_alerts (Motor de Prazos Legais em dias corridos — Art. 97)
CREATE TABLE IF NOT EXISTS sla_alerts (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  alert_type text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  due_date date NOT NULL,
  alert_level text NOT NULL CHECK (alert_level IN ('OK','D-15','D-5','D-1','VENCIDO')),
  message text NOT NULL,
  acknowledged boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (alert_type, entity_id, alert_level)
);

ALTER TABLE sla_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE sla_alerts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sla_alerts_policy ON sla_alerts;
CREATE POLICY sla_alerts_policy ON sla_alerts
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

-- GRANTs
GRANT SELECT, INSERT, UPDATE ON ug_patrimonial_sequences, document_uploads, asset_entries, assets, simplified_charge_items, sla_alerts TO sigbm_app;
GRANT SELECT, INSERT ON asset_lifecycle_events TO sigbm_app;
REVOKE DELETE, TRUNCATE ON assets, asset_entries, asset_lifecycle_events, ug_patrimonial_sequences FROM sigbm_app;
