-- SIGBM-RJ — Fase 3: Movimentação, Termo de Cautela, Transferência de Responsabilidade e Nada Consta

-- 1. movements (Art. 53: dupla custódia obrigatória)
CREATE TABLE IF NOT EXISTS movements (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  asset_id uuid NOT NULL REFERENCES assets(id),
  movement_type text NOT NULL CHECK (movement_type IN ('DISTRIBUICAO_INICIAL','REMANEJAMENTO')),
  from_unit_id uuid NOT NULL REFERENCES organizational_units(id),
  to_unit_id uuid NOT NULL REFERENCES organizational_units(id),
  sender_user_id uuid NOT NULL REFERENCES users(id),
  receiver_user_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'PENDENTE_ACEITE' CHECK (status IN ('PENDENTE_ACEITE','ACEITO','REJEITADO')),
  gestor_awareness_required boolean NOT NULL DEFAULT false,
  gestor_awareness_due_date date,
  gestor_aware_at timestamptz,
  sei_process_number text,
  pdf_sha256_hash text,
  verification_code text,
  sent_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_movement_dual_custody CHECK (sender_user_id <> receiver_user_id)
);

ALTER TABLE movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE movements FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS movements_policy ON movements;
CREATE POLICY movements_policy ON movements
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

-- 2. cautelas (Arts. 14 e 15: trava de vínculo precário)
CREATE TABLE IF NOT EXISTS cautelas (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  asset_id uuid NOT NULL REFERENCES assets(id),
  requested_for_user_id uuid NOT NULL REFERENCES users(id),
  responsible_user_id uuid NOT NULL REFERENCES users(id),
  redirected_to_supervisor boolean NOT NULL DEFAULT false,
  exception_applied boolean NOT NULL DEFAULT false,
  force_majeure_justification text,
  exception_approved_by uuid REFERENCES users(id),
  exclusive_use_justification text,
  status text NOT NULL DEFAULT 'ATIVA' CHECK (status IN ('ATIVA','BAIXADA')),
  sei_process_number text,
  pdf_sha256_hash text,
  verification_code text,
  signed_at timestamptz NOT NULL DEFAULT now(),
  returned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE cautelas ENABLE ROW LEVEL SECURITY;
ALTER TABLE cautelas FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cautelas_policy ON cautelas;
CREATE POLICY cautelas_policy ON cautelas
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

-- 3. responsibility_transfers (Arts. 10-12)
CREATE TABLE IF NOT EXISTS responsibility_transfers (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  unit_id uuid NOT NULL REFERENCES organizational_units(id),
  outgoing_user_id uuid NOT NULL REFERENCES users(id),
  incoming_user_id uuid NOT NULL REFERENCES users(id),
  outgoing_role text NOT NULL CHECK (
    outgoing_role IN ('GESTOR_BENS_MOVEIS','AGENTE_BENS_MOVEIS','ENCARREGADO_BENS_MOVEIS')
  ),
  is_substitute_handover boolean NOT NULL DEFAULT false,
  transfer_inventory_id uuid,
  validator_user_id uuid REFERENCES users(id),
  reason text NOT NULL,
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'PENDENTE_ASSINATURA' CHECK (
    status IN ('PENDENTE_ASSINATURA','VALIDADO','CONCLUIDO')
  ),
  outgoing_signed_at timestamptz,
  incoming_signed_at timestamptz,
  validated_at timestamptz,
  sei_process_number text,
  pdf_sha256_hash text,
  verification_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_transfer_distinct_users CHECK (outgoing_user_id <> incoming_user_id)
);

ALTER TABLE responsibility_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE responsibility_transfers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS resp_transfers_policy ON responsibility_transfers;
CREATE POLICY resp_transfers_policy ON responsibility_transfers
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

-- 4. clearance_certificates (Certidão de Nada Consta para o RH)
CREATE TABLE IF NOT EXISTS clearance_certificates (
  id uuid PRIMARY KEY,
  orgao_id uuid NOT NULL,
  ug_id uuid NOT NULL,
  ua_id uuid,
  subunidade_id uuid,
  transfer_id uuid NOT NULL REFERENCES responsibility_transfers(id),
  user_id uuid NOT NULL REFERENCES users(id),
  issued_by_user_id uuid NOT NULL REFERENCES users(id),
  sent_to_hr_at timestamptz,
  sei_process_number text,
  pdf_sha256_hash text NOT NULL,
  verification_code text NOT NULL UNIQUE,
  issued_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_clearance_not_self CHECK (user_id <> issued_by_user_id)
);

ALTER TABLE clearance_certificates ENABLE ROW LEVEL SECURITY;
ALTER TABLE clearance_certificates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS clearance_policy ON clearance_certificates;
CREATE POLICY clearance_policy ON clearance_certificates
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

GRANT SELECT, INSERT, UPDATE ON movements, cautelas, responsibility_transfers, clearance_certificates TO sigbm_app;
REVOKE DELETE, TRUNCATE ON movements, cautelas, responsibility_transfers, clearance_certificates FROM sigbm_app;
