-- SIGBM-RJ — Fase 5: Motor Contábil, Depreciação, Reavaliação, Impairment e Prestação de Contas

CREATE TABLE IF NOT EXISTS depreciation_runs (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  competence_year integer NOT NULL,
  competence_month integer NOT NULL CHECK (competence_month BETWEEN 1 AND 12),
  total_assets_processed integer NOT NULL DEFAULT 0,
  total_depreciation_amount numeric(15,2) NOT NULL DEFAULT 0.00,
  siafe_export_batch_id text,
  executed_by_user_id uuid NOT NULL REFERENCES users(id),
  executed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ug_id, competence_year, competence_month)
);

ALTER TABLE depreciation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE depreciation_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS depr_runs_policy ON depreciation_runs;
CREATE POLICY depr_runs_policy ON depreciation_runs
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

CREATE TABLE IF NOT EXISTS depreciation_entries (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES depreciation_runs(id),
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  asset_id uuid NOT NULL REFERENCES assets(id),
  monthly_quota numeric(15,2) NOT NULL,
  accumulated_after numeric(15,2) NOT NULL,
  net_book_value_after numeric(15,2) NOT NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE depreciation_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE depreciation_entries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS depr_entries_policy ON depreciation_entries;
CREATE POLICY depr_entries_policy ON depreciation_entries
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

CREATE TABLE IF NOT EXISTS valuation_adjustments (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  asset_id uuid NOT NULL REFERENCES assets(id),
  commission_id uuid REFERENCES commissions(id),
  adjustment_type text NOT NULL CHECK (
    adjustment_type IN ('REAVALIACAO','IMPAIRMENT','RECOMPOSICAO_PECA')
  ),
  amount_delta numeric(15,2) NOT NULL,
  previous_nbv numeric(15,2) NOT NULL,
  new_nbv numeric(15,2) NOT NULL,
  justification text NOT NULL,
  sei_process_number text,
  executed_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE valuation_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE valuation_adjustments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS val_adj_policy ON valuation_adjustments;
CREATE POLICY val_adj_policy ON valuation_adjustments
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

CREATE TABLE IF NOT EXISTS monthly_accounting_closures (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  competence_year integer NOT NULL,
  competence_month integer NOT NULL CHECK (competence_month BETWEEN 1 AND 12),
  physical_gross_total numeric(15,2) NOT NULL,
  physical_net_total numeric(15,2) NOT NULL,
  siafe_net_total numeric(15,2) NOT NULL,
  reconciliation_diff numeric(15,2) NOT NULL,
  reconciled boolean NOT NULL,
  siafe_rmb_protocol text NOT NULL,
  closed_by_user_id uuid NOT NULL REFERENCES users(id),
  closed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ug_id, competence_year, competence_month)
);

ALTER TABLE monthly_accounting_closures ENABLE ROW LEVEL SECURITY;
ALTER TABLE monthly_accounting_closures FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS acct_closure_policy ON monthly_accounting_closures;
CREATE POLICY acct_closure_policy ON monthly_accounting_closures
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

GRANT SELECT, INSERT, UPDATE ON depreciation_runs, depreciation_entries, valuation_adjustments, monthly_accounting_closures TO sigbm_app;
REVOKE DELETE, TRUNCATE ON depreciation_runs, depreciation_entries, valuation_adjustments, monthly_accounting_closures FROM sigbm_app;
