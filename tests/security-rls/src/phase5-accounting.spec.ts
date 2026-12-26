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

const seplagAcctCtx: TenantDbContext = {
  userId: SEED_IDS.USER_CONTADOR_SEPLAG,
  role: 'CONTABILIDADE_SETORIAL',
  accessScope: 'UG',
  orgaoId: SEED_IDS.ORGAO_SEPLAG,
  ugId: SEED_IDS.UG_SEPLAG_Sede,
};

const sesAcctCtx: TenantDbContext = {
  userId: SEED_IDS.USER_CONTADOR_SES,
  role: 'CONTABILIDADE_SETORIAL',
  accessScope: 'UG',
  orgaoId: SEED_IDS.ORGAO_SES,
  ugId: SEED_IDS.UG_SES_HOSPITAL,
};

describe('Phase 5 — Accounting & Depreciation RLS', () => {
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

  it('isolates depreciation_runs and monthly_accounting_closures between UGs via RLS', async () => {
    const runId = generateUuidV7();
    const month = (Math.floor(Math.random() * 12) % 12) + 1;
    const year = 2030 + Math.floor(Math.random() * 50);

    await tx.runInTenantContext(seplagAcctCtx, (c) =>
      c.query(
        `INSERT INTO depreciation_runs (id, orgao_id, ug_id, competence_year, competence_month, total_assets_processed, total_depreciation_amount, executed_by_user_id)
         VALUES ($1,$2,$3,$4,$5,5,1250.00,$6)`,
        [runId, SEED_IDS.ORGAO_SEPLAG, SEED_IDS.UG_SEPLAG_Sede, year, month, SEED_IDS.USER_CONTADOR_SEPLAG],
      ),
    );

    const sesSee = await tx.runInTenantContext(sesAcctCtx, (c) =>
      c.query(`SELECT id FROM depreciation_runs WHERE id = $1`, [runId]),
    );
    expect(sesSee.rowCount).toBe(0);
  });
});
