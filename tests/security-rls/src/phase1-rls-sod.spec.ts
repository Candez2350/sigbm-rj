import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SEED_IDS,
  TransactionManager,
  appendAuditLog,
  createAdminPool,
  createAppPool,
  runMigrations,
  runSeed,
  type TenantDbContext,
} from '@sigbm/database';
import {
  generateUuidV7,
  resolveOperationalAuthorityUnit,
  validateCommissionComposition,
  verifyAuditChain,
  SodViolationError,
  type AuditChainEntry,
  type OrgUnitHierarchyNode,
} from '@sigbm/domain';

const seplagCtx: TenantDbContext = {
  userId: SEED_IDS.USER_GESTOR_SEPLAG,
  role: 'GESTOR_BENS_MOVEIS',
  accessScope: 'UG',
  orgaoId: SEED_IDS.ORGAO_SEPLAG,
  ugId: SEED_IDS.UG_SEPLAG_Sede,
  ipAddress: '127.0.0.1',
  userAgent: 'security-rls-test',
};

const sesCtx: TenantDbContext = {
  userId: SEED_IDS.USER_GESTOR_SES,
  role: 'GESTOR_BENS_MOVEIS',
  accessScope: 'UG',
  orgaoId: SEED_IDS.ORGAO_SES,
  ugId: SEED_IDS.UG_SES_HOSPITAL,
  ipAddress: '127.0.0.1',
  userAgent: 'security-rls-test',
};

describe('Phase 1 — PostgreSQL RLS, Audit Immutability & SoD', () => {
  const appPool = createAppPool();
  const adminPool = createAdminPool();
  const tx = new TransactionManager(appPool);

  beforeAll(async () => {
    await runMigrations();
    await runSeed();
  });

  afterAll(async () => {
    await appPool.end();
    await adminPool.end();
  });

  it('connects as non-bypass role sigbm_app and enforces RLS on all Phase 1 tables', async () => {
    const who = await appPool.query<{ current_user: string }>('SELECT current_user');
    expect(who.rows[0]?.current_user).toBe('sigbm_app');

    const rlsRes = await adminPool.query<{ tablename: string; rowsecurity: boolean }>(
      `SELECT tablename, rowsecurity FROM pg_tables
       WHERE schemaname = 'public'
         AND tablename IN ('organizational_units','users','role_assignments','commissions','commission_members','audit_logs','sislog_parameters')`,
    );
    expect(rlsRes.rows.length).toBe(7);
    for (const row of rlsRes.rows) {
      expect(row.rowsecurity).toBe(true);
    }
  });

  it('fails closed (returns 0 rows) when no SET LOCAL tenant context is provided', async () => {
    const res = await appPool.query('SELECT id FROM users');
    expect(res.rowCount).toBe(0);
    const orgs = await appPool.query('SELECT id FROM organizational_units');
    expect(orgs.rowCount).toBe(0);
  });

  it('isolates UG SEPLAG from UG SES across SELECT and INSERT', async () => {
    const seplagUsers = await tx.runInTenantContext(seplagCtx, (c) =>
      c.query<{ id: string; ug_id: string }>('SELECT id, ug_id FROM users'),
    );
    expect(seplagUsers.rows.length).toBeGreaterThan(0);
    expect(seplagUsers.rows.every((u) => u.ug_id === SEED_IDS.UG_SEPLAG_Sede)).toBe(true);
    expect(seplagUsers.rows.some((u) => u.id === SEED_IDS.USER_GESTOR_SES)).toBe(false);

    const sesUsers = await tx.runInTenantContext(sesCtx, (c) =>
      c.query<{ id: string; ug_id: string }>('SELECT id, ug_id FROM users'),
    );
    expect(sesUsers.rows.length).toBeGreaterThan(0);
    expect(sesUsers.rows.every((u) => u.ug_id === SEED_IDS.UG_SES_HOSPITAL)).toBe(true);

    // Cross-tenant INSERT attempt must be blocked by RLS WITH CHECK
    await expect(
      tx.runInTenantContext(seplagCtx, (c) =>
        c.query(
          `INSERT INTO commissions (id, orgao_id, ug_id, target_unit_id, name, purpose, permanency, doerj_act_number, valid_from)
           VALUES ($1, $2, $3, $4, 'Invasao Cross-Tenant', 'INVENTARIO', 'TEMPORARIA', 'DOERJ-999', now())`,
          [generateUuidV7(), SEED_IDS.ORGAO_SES, SEED_IDS.UG_SES_HOSPITAL, SEED_IDS.UG_SES_HOSPITAL],
        ),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it('blocks UPDATE and DELETE on append-only audit_logs (both sigbm_app and admin)', async () => {
    const created = await tx.runInTenantContext(seplagCtx, (c) =>
      appendAuditLog(c, seplagCtx, {
        action: 'RLS_TEST_EVENT',
        entityType: 'organizational_units',
        entityId: SEED_IDS.UG_SEPLAG_Sede,
        afterJson: { check: true },
      }),
    );

    await expect(
      tx.runInTenantContext(seplagCtx, (c) =>
        c.query(`UPDATE audit_logs SET action = 'TAMPERED' WHERE id = $1`, [created.id]),
      ),
    ).rejects.toThrow();

    await expect(
      tx.runInTenantContext(seplagCtx, (c) =>
        c.query(`DELETE FROM audit_logs WHERE id = $1`, [created.id]),
      ),
    ).rejects.toThrow();

    // Even admin/owner is blocked by the immutable trigger
    await expect(
      adminPool.query(`UPDATE audit_logs SET action = 'TAMPERED' WHERE id = $1`, [created.id]),
    ).rejects.toThrow(/AUDIT_LOG_IMMUTABLE/);
  });

  it('maintains a verifiable SHA-256 hash chain in audit_logs', async () => {
    const res = await adminPool.query<{
      id: string;
      actor_id: string;
      role_at_time: string;
      unit_id: string | null;
      orgao_id: string | null;
      ug_id: string | null;
      action: string;
      entity_type: string;
      entity_id: string;
      before_json: unknown;
      after_json: unknown;
      ip_address: string | null;
      user_agent: string | null;
      sei_reference: string | null;
      created_at: Date;
      prev_hash: string;
      entry_hash: string;
    }>('SELECT * FROM audit_logs ORDER BY seq ASC');

    const chain: AuditChainEntry[] = res.rows.map((r) => ({
      id: r.id,
      actorId: r.actor_id,
      roleAtTime: r.role_at_time,
      unitId: r.unit_id,
      orgaoId: r.orgao_id,
      ugId: r.ug_id,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      beforeJson: r.before_json,
      afterJson: r.after_json,
      ipAddress: r.ip_address,
      userAgent: r.user_agent,
      seiReference: r.sei_reference,
      createdAt: new Date(r.created_at).toISOString(),
      prevHash: r.prev_hash,
      entryHash: r.entry_hash,
    }));

    expect(chain.length).toBeGreaterThanOrEqual(1);
    const verification = verifyAuditChain(chain);
    expect(verification.valid).toBe(true);
  });

  it('enforces GESTOR_BENS_MOVEIS x CONTABILIDADE_SETORIAL exclusivity at database trigger level', async () => {
    await expect(
      tx.runInTenantContext(seplagCtx, (c) =>
        c.query(
          `INSERT INTO role_assignments (
            id, user_id, unit_id, orgao_id, ug_id, role, doerj_act_number, valid_from, status
          ) VALUES ($1,$2,$3,$4,$5,'CONTABILIDADE_SETORIAL','DOERJ-CONFLITO',now(),'ACTIVE')`,
          [
            generateUuidV7(),
            SEED_IDS.USER_GESTOR_SEPLAG,
            SEED_IDS.UG_SEPLAG_Sede,
            SEED_IDS.ORGAO_SEPLAG,
            SEED_IDS.UG_SEPLAG_Sede,
          ],
        ),
      ),
    ).rejects.toThrow(/SOD_GESTOR_CONTABILIDADE_CONFLICT/);
  });

  it('blocks invalid commissions and verifies Art. 99 UG inheritance', async () => {
    expect(() =>
      validateCommissionComposition({
        targetUnitId: SEED_IDS.UA_SEPLAG_PROPRIA,
        doerjActNumber: 'DOERJ-TEST-1',
        members: [
          { userId: SEED_IDS.USER_AGENTE_SEPLAG, employmentType: 'EFETIVO' },
          { userId: SEED_IDS.USER_COMISSAO_1, employmentType: 'EFETIVO' },
          { userId: SEED_IDS.USER_COMISSAO_2, employmentType: 'COMISSIONADO' },
        ],
        activeAssetCustodiansForTargetUnit: [SEED_IDS.USER_AGENTE_SEPLAG],
      }),
    ).toThrowError(SodViolationError);

    const unitsRes = await tx.runInTenantContext(seplagCtx, (c) =>
      c.query<{
        id: string;
        parent_id: string | null;
        type: OrgUnitHierarchyNode['type'];
        ug_id: string | null;
        has_structured_asset_sector: boolean;
      }>('SELECT id, parent_id, type, ug_id, has_structured_asset_sector FROM organizational_units'),
    );
    const map = new Map<string, OrgUnitHierarchyNode>(
      unitsRes.rows.map((u) => [
        u.id,
        {
          id: u.id,
          parentId: u.parent_id,
          type: u.type,
          ugId: u.ug_id,
          hasStructuredAssetSector: u.has_structured_asset_sector,
        },
      ]),
    );
    const unstructured = map.get(SEED_IDS.UA_SEPLAG_ALUGADA_SEM_SETOR)!;
    expect(resolveOperationalAuthorityUnit(unstructured, map)).toEqual({
      authorityUnitId: SEED_IDS.UG_SEPLAG_Sede,
      inheritedFromUg: true,
    });
  });
});
