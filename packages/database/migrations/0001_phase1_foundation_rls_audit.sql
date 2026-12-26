-- SIGBM-RJ — Fase 1: Fundação, Multi-Tenancy (RLS), Governança e Trilha de Auditoria Imutável
-- Base Normativa: Decreto Estadual RJ nº 49.289/2024 (retificado em 18/09/2024)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Role de aplicação SEM superuser e SEM bypass de RLS
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigbm_app') THEN
    CREATE ROLE sigbm_app WITH LOGIN PASSWORD 'sigbm_app_pass'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  ELSE
    ALTER ROLE sigbm_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO sigbm_app;

-- Helper functions for fail-closed RLS evaluation
CREATE OR REPLACE FUNCTION app_current_scope() RETURNS text AS $$
  SELECT COALESCE(NULLIF(current_setting('app.access_scope', true), ''), 'DENY');
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION app_current_orgao_id() RETURNS uuid AS $$
  SELECT NULLIF(current_setting('app.current_orgao_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION app_current_ug_id() RETURNS uuid AS $$
  SELECT NULLIF(current_setting('app.current_ug_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION app_current_ua_id() RETURNS uuid AS $$
  SELECT NULLIF(current_setting('app.current_ua_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION app_current_subunidade_id() RETURNS uuid AS $$
  SELECT NULLIF(current_setting('app.current_subunidade_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION app_current_user_id() RETURNS uuid AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

-- 2. organizational_units (SISLOG -> ORGAO -> UG -> UA -> SUBUNIDADE -> LOCALIDADE)
CREATE TABLE IF NOT EXISTS organizational_units (
  id uuid PRIMARY KEY,
  parent_id uuid REFERENCES organizational_units(id),
  orgao_id uuid,
  ug_id uuid,
  ua_id uuid,
  subunidade_id uuid,
  type text NOT NULL CHECK (type IN ('SISLOG', 'ORGAO', 'UG', 'UA', 'SUBUNIDADE', 'LOCALIDADE')),
  code_ug text,
  name text NOT NULL,
  has_structured_asset_sector boolean NOT NULL DEFAULT false,
  is_rented_property boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_org_units_orgao_ug ON organizational_units(orgao_id, ug_id);
CREATE INDEX IF NOT EXISTS idx_org_units_parent ON organizational_units(parent_id);

ALTER TABLE organizational_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizational_units FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS org_units_read_policy ON organizational_units;
CREATE POLICY org_units_read_policy ON organizational_units
  FOR SELECT
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (app_current_scope() IN ('UG', 'UA', 'SUBUNIDADE', 'USER') AND ug_id = app_current_ug_id())
    OR (app_current_scope() IN ('UG', 'UA', 'SUBUNIDADE', 'USER') AND id = app_current_orgao_id())
    OR (type = 'SISLOG' AND app_current_scope() <> 'DENY')
  );

DROP POLICY IF EXISTS org_units_write_policy ON organizational_units;
CREATE POLICY org_units_write_policy ON organizational_units
  FOR INSERT
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (app_current_scope() = 'UG' AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

DROP POLICY IF EXISTS org_units_update_policy ON organizational_units;
CREATE POLICY org_units_update_policy ON organizational_units
  FOR UPDATE
  USING (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (app_current_scope() = 'UG' AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  )
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (app_current_scope() = 'UG' AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 3. users (com vínculo funcional e chefia imediata)
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL,
  registration_number text NOT NULL,
  cpf_encrypted text NOT NULL,
  cpf_masked text NOT NULL,
  employment_type text NOT NULL CHECK (
    employment_type IN ('EFETIVO', 'COMISSIONADO', 'TEMPORARIO', 'TERCEIRIZADO', 'ESTAGIARIO')
  ),
  immediate_supervisor_id uuid REFERENCES users(id),
  mfa_secret_encrypted text NOT NULL,
  password_hash text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(orgao_id, ug_id, ua_id, subunidade_id);

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_read_policy ON users;
CREATE POLICY users_read_policy ON users
  FOR SELECT
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (app_current_scope() IN ('UG', 'UA', 'SUBUNIDADE', 'USER') AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

DROP POLICY IF EXISTS users_write_policy ON users;
CREATE POLICY users_write_policy ON users
  FOR INSERT
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (app_current_scope() = 'UG' AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

DROP POLICY IF EXISTS users_update_policy ON users;
CREATE POLICY users_update_policy ON users
  FOR UPDATE
  USING (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (app_current_scope() = 'UG' AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  )
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (app_current_scope() = 'UG' AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 4. role_assignments (14 papéis do Decreto, DOERJ, substituição eventual)
CREATE TABLE IF NOT EXISTS role_assignments (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  unit_id uuid NOT NULL REFERENCES organizational_units(id),
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  role text NOT NULL CHECK (
    role IN (
      'ORGAO_CENTRAL_SISLOG',
      'GOVERNADOR',
      'TITULAR_UG',
      'GESTOR_BENS_MOVEIS',
      'AGENTE_BENS_MOVEIS',
      'ENCARREGADO_BENS_MOVEIS',
      'SUBSTITUTO_EVENTUAL',
      'MEMBRO_COMISSAO',
      'CONTABILIDADE_SETORIAL',
      'ASSESSORIA_JURIDICA',
      'CORREGEDORIA_SETORIAL',
      'RECURSOS_HUMANOS',
      'USUARIO',
      'AUDITOR_CONTROLE'
    )
  ),
  is_substitute boolean NOT NULL DEFAULT false,
  substituting_assignment_id uuid REFERENCES role_assignments(id),
  doerj_act_number text,
  doerj_published_at timestamptz,
  valid_from timestamptz NOT NULL,
  valid_until timestamptz,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED', 'EXPIRED')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_role_assignments_tenant ON role_assignments(orgao_id, ug_id, user_id, role);

-- SoD Trigger: exclusividade mútua GESTOR_BENS_MOVEIS x CONTABILIDADE_SETORIAL na mesma UG
CREATE OR REPLACE FUNCTION enforce_gestor_accountant_exclusivity() RETURNS trigger AS $$
DECLARE
  v_conflict text;
BEGIN
  IF NEW.status <> 'ACTIVE' THEN
    RETURN NEW;
  END IF;

  IF NEW.role = 'GESTOR_BENS_MOVEIS' THEN
    v_conflict := 'CONTABILIDADE_SETORIAL';
  ELSIF NEW.role = 'CONTABILIDADE_SETORIAL' THEN
    v_conflict := 'GESTOR_BENS_MOVEIS';
  ELSE
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM role_assignments ra
    WHERE ra.user_id = NEW.user_id
      AND ra.ug_id = NEW.ug_id
      AND ra.role = v_conflict
      AND ra.status = 'ACTIVE'
      AND ra.id <> NEW.id
      AND (ra.valid_until IS NULL OR ra.valid_until >= NEW.valid_from)
      AND (NEW.valid_until IS NULL OR NEW.valid_until >= ra.valid_from)
  ) THEN
    RAISE EXCEPTION 'SOD_GESTOR_CONTABILIDADE_CONFLICT: usuario % nao pode acumular % e % na mesma UG %',
      NEW.user_id, NEW.role, v_conflict, NEW.ug_id
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_gestor_accountant_exclusivity ON role_assignments;
CREATE TRIGGER trg_gestor_accountant_exclusivity
  BEFORE INSERT OR UPDATE ON role_assignments
  FOR EACH ROW
  EXECUTE FUNCTION enforce_gestor_accountant_exclusivity();

ALTER TABLE role_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_assignments FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS role_assignments_read_policy ON role_assignments;
CREATE POLICY role_assignments_read_policy ON role_assignments
  FOR SELECT
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (app_current_scope() IN ('UG', 'UA', 'SUBUNIDADE', 'USER') AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

DROP POLICY IF EXISTS role_assignments_insert_policy ON role_assignments;
CREATE POLICY role_assignments_insert_policy ON role_assignments
  FOR INSERT
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (app_current_scope() = 'UG' AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

DROP POLICY IF EXISTS role_assignments_update_policy ON role_assignments;
CREATE POLICY role_assignments_update_policy ON role_assignments
  FOR UPDATE
  USING (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (app_current_scope() = 'UG' AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  )
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (app_current_scope() = 'UG' AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 5. commissions & commission_members (Arts. 23, 59, 79)
CREATE TABLE IF NOT EXISTS commissions (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  target_unit_id uuid NOT NULL REFERENCES organizational_units(id),
  name text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('INVENTARIO', 'DESFAZIMENTO', 'AVALIACAO')),
  permanency text NOT NULL CHECK (permanency IN ('PERMANENTE', 'TEMPORARIA')),
  doerj_act_number text NOT NULL CHECK (length(trim(doerj_act_number)) > 0),
  valid_from timestamptz NOT NULL,
  valid_until timestamptz,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CLOSED', 'REVOKED')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS commission_members (
  id uuid PRIMARY KEY,
  commission_id uuid NOT NULL REFERENCES commissions(id),
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  user_id uuid NOT NULL REFERENCES users(id),
  employment_type text NOT NULL CHECK (
    employment_type IN ('EFETIVO', 'COMISSIONADO', 'TEMPORARIO', 'TERCEIRIZADO', 'ESTAGIARIO')
  ),
  technical_qualification text,
  has_external_technical_justification boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (commission_id, user_id)
);

ALTER TABLE commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE commissions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS commissions_read_policy ON commissions;
CREATE POLICY commissions_read_policy ON commissions
  FOR SELECT
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (app_current_scope() IN ('UG', 'UA', 'SUBUNIDADE', 'USER') AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );
DROP POLICY IF EXISTS commissions_write_policy ON commissions;
CREATE POLICY commissions_write_policy ON commissions
  FOR ALL
  USING (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (app_current_scope() = 'UG' AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  )
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (app_current_scope() = 'UG' AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

ALTER TABLE commission_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE commission_members FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS commission_members_read_policy ON commission_members;
CREATE POLICY commission_members_read_policy ON commission_members
  FOR SELECT
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (app_current_scope() IN ('UG', 'UA', 'SUBUNIDADE', 'USER') AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );
DROP POLICY IF EXISTS commission_members_write_policy ON commission_members;
CREATE POLICY commission_members_write_policy ON commission_members
  FOR ALL
  USING (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (app_current_scope() = 'UG' AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  )
  WITH CHECK (
    app_current_scope() = 'SISLOG_ADMIN'
    OR (app_current_scope() = 'UG' AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
  );

-- 6. sislog_parameters (parâmetros globais normativos, ex.: teto baixo valor, calendário eleitoral)
CREATE TABLE IF NOT EXISTS sislog_parameters (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  param_key text NOT NULL UNIQUE,
  param_value jsonb NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE sislog_parameters ENABLE ROW LEVEL SECURITY;
ALTER TABLE sislog_parameters FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sislog_parameters_read_policy ON sislog_parameters;
CREATE POLICY sislog_parameters_read_policy ON sislog_parameters
  FOR SELECT
  USING (app_current_scope() <> 'DENY');
DROP POLICY IF EXISTS sislog_parameters_write_policy ON sislog_parameters;
CREATE POLICY sislog_parameters_write_policy ON sislog_parameters
  FOR ALL
  USING (app_current_scope() = 'SISLOG_ADMIN')
  WITH CHECK (app_current_scope() = 'SISLOG_ADMIN');

-- 7. audit_logs (Forensic Ledger estritamente APPEND-ONLY com hash encadeado SHA-256)
CREATE TABLE IF NOT EXISTS audit_logs (
  seq bigserial NOT NULL,
  id uuid PRIMARY KEY,
  actor_id uuid NOT NULL,
  role_at_time text NOT NULL,
  unit_id uuid,
  orgao_id uuid,
  ug_id uuid,
  ua_id uuid,
  subunidade_id uuid,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  before_json jsonb,
  after_json jsonb,
  ip_address text,
  user_agent text,
  sei_reference text,
  prev_hash text NOT NULL,
  entry_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_seq ON audit_logs(seq);
CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant ON audit_logs(orgao_id, ug_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id);

-- Trigger blocking UPDATE and DELETE even for table owner / superuser
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'AUDIT_LOG_IMMUTABLE: operacao % bloqueada na tabela append-only audit_logs', TG_OP
    USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_logs_read_policy ON audit_logs;
CREATE POLICY audit_logs_read_policy ON audit_logs
  FOR SELECT
  USING (
    app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
    OR (app_current_scope() = 'ORGAO' AND orgao_id = app_current_orgao_id())
    OR (app_current_scope() IN ('UG', 'UA', 'SUBUNIDADE') AND orgao_id = app_current_orgao_id() AND ug_id = app_current_ug_id())
    OR (app_current_scope() = 'USER' AND actor_id = app_current_user_id())
  );

DROP POLICY IF EXISTS audit_logs_insert_policy ON audit_logs;
CREATE POLICY audit_logs_insert_policy ON audit_logs
  FOR INSERT
  WITH CHECK (
    app_current_scope() <> 'DENY'
    AND (
      app_current_scope() IN ('SISLOG_ADMIN', 'GLOBAL_READ')
      OR (orgao_id = app_current_orgao_id() AND (ug_id IS NULL OR ug_id = app_current_ug_id()))
    )
  );

-- 8. Controlled Cross-Tenant Read-Only View for CGE/AGE and TCE-RJ
CREATE OR REPLACE VIEW v_audit_readonly AS
SELECT
  seq,
  id,
  actor_id,
  role_at_time,
  unit_id,
  orgao_id,
  ug_id,
  action,
  entity_type,
  entity_id,
  before_json,
  after_json,
  sei_reference,
  prev_hash,
  entry_hash,
  created_at
FROM audit_logs
ORDER BY seq ASC;

-- Restrictive GRANTs for sigbm_app
GRANT SELECT, INSERT, UPDATE ON organizational_units, users, role_assignments, commissions, commission_members, sislog_parameters TO sigbm_app;
GRANT SELECT, INSERT ON audit_logs TO sigbm_app;
GRANT USAGE, SELECT ON SEQUENCE audit_logs_seq_seq TO sigbm_app;
GRANT SELECT ON v_audit_readonly TO sigbm_app;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM sigbm_app;
REVOKE DELETE, TRUNCATE ON organizational_units, users, role_assignments, commissions, commission_members, sislog_parameters FROM sigbm_app;
