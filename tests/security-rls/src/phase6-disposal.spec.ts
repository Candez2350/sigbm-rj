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
import { generateUuidV7, isTransitoryAccountExpired } from '@sigbm/domain';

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

describe('Phase 6 — Disposal RLS, Cross-Tenant Showcase & 12-Month Reversal', () => {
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

  it('exposes Showcase via cross-tenant Data Minimization view while isolating disposal_processes', async () => {
    const assetId = generateUuidV7();
    const disposalId = generateUuidV7();
    const listingId = generateUuidV7();
    const patNum = `UG-D-${Date.now().toString().slice(-6)}`;

    await tx.runInTenantContext(seplagCtx, async (c) => {
      await c.query(
        `INSERT INTO assets (id, orgao_id, ug_id, current_unit_id, patrimonial_number, is_identified, control_regime, description, acquisition_value, net_book_value, status)
         VALUES ($1,$2,$3,$4,$5,true,'PATRIMONIAL_INDIVIDUAL','Mesa Inservivel',1500.00,500.00,'PUBLICADO_VITRINE_SISLOG')`,
        [assetId, SEED_IDS.ORGAO_SEPLAG, SEED_IDS.UG_SEPLAG_Sede, SEED_IDS.UA_SEPLAG_PROPRIA, patNum],
      );
      await c.query(
        `INSERT INTO disposal_processes (id, orgao_id, ug_id, asset_id, destination, status, initiated_by_user_id, inservible_subtype, transitory_account_at)
         VALUES ($1,$2,$3,$4,'VENDA_LEILAO','PUBLICADO_VITRINE_SISLOG',$5,'RECUPERAVEL',now() - interval '13 months')`,
        [disposalId, SEED_IDS.ORGAO_SEPLAG, SEED_IDS.UG_SEPLAG_Sede, assetId, SEED_IDS.USER_GESTOR_SEPLAG],
      );
      await c.query(
        `INSERT INTO sislog_showcase_listings (id, disposal_process_id, orgao_id, ug_id, asset_id, patrimonial_number, public_description, conservation_state, inservible_subtype, min_release_date)
         VALUES ($1,$2,$3,$4,$5,$6,'Mesa Inservivel','REGULAR','RECUPERAVEL',current_date + 30)`,
        [listingId, disposalId, SEED_IDS.ORGAO_SEPLAG, SEED_IDS.UG_SEPLAG_Sede, assetId, patNum],
      );
    });

    // SES cannot read SEPLAG disposal_processes directly (RLS isolated)
    const sesDisposal = await tx.runInTenantContext(sesCtx, (c) =>
      c.query(`SELECT id FROM disposal_processes WHERE id = $1`, [disposalId]),
    );
    expect(sesDisposal.rowCount).toBe(0);

    // SES CAN see the public listing in v_sislog_showcase (controlled cross-tenant view)
    const sesShowcase = await tx.runInTenantContext(sesCtx, (c) =>
      c.query(`SELECT id, patrimonial_number FROM v_sislog_showcase WHERE id = $1`, [listingId]),
    );
    expect(sesShowcase.rowCount).toBe(1);

    // Confirm 12-month transitory account expiry check triggers reversal
    const dispRow = await tx.runInTenantContext(seplagCtx, (c) =>
      c.query<{ transitory_account_at: Date }>(
        `SELECT transitory_account_at FROM disposal_processes WHERE id = $1`,
        [disposalId],
      ),
    );
    expect(isTransitoryAccountExpired(new Date(dispRow.rows[0]!.transitory_account_at))).toBe(true);
  });
});
