import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SEED_IDS,
  TransactionManager,
  createAdminPool,
  createAppPool,
  runMigrations,
  runSeed,
  type TenantDbContext,
} from '@sigbm/database';
import { generateUuidV7 } from '@sigbm/domain';

const seplagCtx: TenantDbContext = {
  userId: SEED_IDS.USER_GESTOR_SEPLAG,
  role: 'GESTOR_BENS_MOVEIS',
  accessScope: 'UG',
  orgaoId: SEED_IDS.ORGAO_SEPLAG,
  ugId: SEED_IDS.UG_SEPLAG_Sede,
};

const sesCtx: TenantDbContext = {
  userId: SEED_IDS.USER_GESTOR_SES,
  role: 'GESTOR_BENS_MOVEIS',
  accessScope: 'UG',
  orgaoId: SEED_IDS.ORGAO_SES,
  ugId: SEED_IDS.UG_SES_HOSPITAL,
};

describe('Phase 4 — Inventory RLS, Offline Idempotency & Recovered Asset Lineage', () => {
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

  it('guarantees idempotent offline sync via UNIQUE client_mutation_id and isolates via RLS', async () => {
    const commId = generateUuidV7();
    const invId = generateUuidV7();
    const mutId = `offline-mut-${Date.now()}`;

    await tx.runInTenantContext(seplagCtx, async (c) => {
      await c.query(
        `INSERT INTO commissions (id, orgao_id, ug_id, target_unit_id, name, purpose, permanency, doerj_act_number, valid_from)
         VALUES ($1,$2,$3,$4,'Comissao Inv P4','INVENTARIO','TEMPORARIA','DOERJ-P4-001',now())`,
        [commId, SEED_IDS.ORGAO_SEPLAG, SEED_IDS.UG_SEPLAG_Sede, SEED_IDS.UA_SEPLAG_PROPRIA],
      );
      await c.query(
        `INSERT INTO inventories (id, orgao_id, ug_id, target_unit_id, commission_id, inventory_type, reference_date, fiscal_year, opened_by_user_id)
         VALUES ($1,$2,$3,$4,$5,'ANUAL','2026-12-31',2026,$6)`,
        [invId, SEED_IDS.ORGAO_SEPLAG, SEED_IDS.UG_SEPLAG_Sede, SEED_IDS.UA_SEPLAG_PROPRIA, commId, SEED_IDS.USER_GESTOR_SEPLAG],
      );
      await c.query(
        `INSERT INTO inventory_items (id, inventory_id, orgao_id, ug_id, client_mutation_id, unit_id, finding_status, collected_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6,'ACHADO',$7)
         ON CONFLICT (client_mutation_id) DO NOTHING`,
        [generateUuidV7(), invId, SEED_IDS.ORGAO_SEPLAG, SEED_IDS.UG_SEPLAG_Sede, mutId, SEED_IDS.UA_SEPLAG_PROPRIA, SEED_IDS.USER_GESTOR_SEPLAG],
      );
      // Duplicate replay must not duplicate row
      const dup = await c.query(
        `INSERT INTO inventory_items (id, inventory_id, orgao_id, ug_id, client_mutation_id, unit_id, finding_status, collected_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6,'ACHADO',$7)
         ON CONFLICT (client_mutation_id) DO NOTHING`,
        [generateUuidV7(), invId, SEED_IDS.ORGAO_SEPLAG, SEED_IDS.UG_SEPLAG_Sede, mutId, SEED_IDS.UA_SEPLAG_PROPRIA, SEED_IDS.USER_GESTOR_SEPLAG],
      );
      expect(dup.rowCount).toBe(0);
    });

    const sesSee = await tx.runInTenantContext(sesCtx, (c) =>
      c.query(`SELECT id FROM inventories WHERE id = $1`, [invId]),
    );
    expect(sesSee.rowCount).toBe(0);
  });
});
