-- SIGBM-RJ — Fase 4: Inventário Inteligente (5 tipos + coleta offline idempotente) e Sinistros

CREATE TABLE IF NOT EXISTS inventories (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  target_unit_id uuid NOT NULL REFERENCES organizational_units(id),
  commission_id uuid NOT NULL REFERENCES commissions(id),
  inventory_type text NOT NULL CHECK (
    inventory_type IN ('INICIAL','ANUAL','TRANSFERENCIA','EVENTUAL','EXTINCAO')
  ),
  reference_date date NOT NULL,
  fiscal_year integer NOT NULL,
  third_party_report_ref text,
  third_party_imported_at timestamptz,
  status text NOT NULL DEFAULT 'ABERTO' CHECK (status IN ('ABERTO','EM_COLETA','CONSOLIDADO','FECHADO')),
  total_expected integer NOT NULL DEFAULT 0,
  total_located integer NOT NULL DEFAULT 0,
  total_found integer NOT NULL DEFAULT 0,
  total_missing integer NOT NULL DEFAULT 0,
  total_gross_value numeric(15,2) NOT NULL DEFAULT 0.00,
  total_net_value numeric(15,2) NOT NULL DEFAULT 0.00,
  observations text,
  subtotals_by_unit jsonb,
  sei_process_number text,
  pdf_sha256_hash text,
  verification_code text,
  opened_by_user_id uuid NOT NULL REFERENCES users(id),
  closed_by_user_id uuid REFERENCES users(id),
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE inventories ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventories FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS inventories_policy ON inventories;
CREATE POLICY inventories_policy ON inventories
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

CREATE TABLE IF NOT EXISTS inventory_items (
  id uuid PRIMARY KEY,
  inventory_id uuid NOT NULL REFERENCES inventories(id),
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  client_mutation_id text NOT NULL UNIQUE,
  asset_id uuid REFERENCES assets(id),
  patrimonial_number_scanned text,
  unit_id uuid NOT NULL REFERENCES organizational_units(id),
  finding_status text NOT NULL CHECK (finding_status IN ('LOCALIZADO','ACHADO','EXTRAVIADO')),
  conservation_state text CHECK (conservation_state IN ('EXCELENTE','BOM','REGULAR','PESSIMO')),
  functional_condition text CHECK (functional_condition IN ('EM_USO','ARMAZENADO','INSERVIVEL')),
  justification text,
  photo_base64 text,
  collected_by_user_id uuid NOT NULL REFERENCES users(id),
  collected_at timestamptz NOT NULL DEFAULT now(),
  synced_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS inventory_items_policy ON inventory_items;
CREATE POLICY inventory_items_policy ON inventory_items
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

CREATE TABLE IF NOT EXISTS incident_reports (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  asset_id uuid NOT NULL REFERENCES assets(id),
  inventory_id uuid REFERENCES inventories(id),
  incident_type text NOT NULL CHECK (
    incident_type IN ('FURTO','ROUBO','EXTRAVIO','OBITO_SEMOVENTE','DANO_SINISTRO')
  ),
  description text NOT NULL,
  police_report_number text,
  veterinary_report_doc_id uuid REFERENCES document_uploads(id),
  corregedoria_sei_process text,
  status text NOT NULL DEFAULT 'ABERTO' CHECK (
    status IN ('ABERTO','EM_APURACAO','BAIXADO','RECUPERADO')
  ),
  recovered_asset_id uuid REFERENCES assets(id),
  reported_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE incident_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE incident_reports FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS incidents_policy ON incident_reports;
CREATE POLICY incidents_policy ON incident_reports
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

GRANT SELECT, INSERT, UPDATE ON inventories, inventory_items, incident_reports TO sigbm_app;
REVOKE DELETE, TRUNCATE ON inventories, inventory_items, incident_reports FROM sigbm_app;
