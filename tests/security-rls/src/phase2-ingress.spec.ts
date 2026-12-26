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

describe('Phase 2 — Patrimonial Number Immutability, Art. 48 §3º Lock & RLS', () => {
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

  it('blocks distributing/inserting asset into EM_USO before incorporation/identification (Art. 48 §3º)', async () => {
    await expect(
      tx.runInTenantContext(seplagCtx, (c) =>
        c.query(
          `INSERT INTO assets (
            id, orgao_id, ug_id, current_unit_id, patrimonial_number, is_identified,
            control_regime, description, acquisition_value, net_book_value, status
          ) VALUES ($1,$2,$3,$4,NULL,false,'PATRIMONIAL_INDIVIDUAL','Notebook sem placa',5000.00,5000.00,'EM_USO')`,
          [generateUuidV7(), SEED_IDS.ORGAO_SEPLAG, SEED_IDS.UG_SEPLAG_Sede, SEED_IDS.UA_SEPLAG_PROPRIA],
        ),
      ),
    ).rejects.toThrow(/ASSET_NOT_IDENTIFIED_ART48/);
  });

  it('prevents editing patrimonial_number, reusing it, or deleting an asset (Art. 48)', async () => {
    const assetId = generateUuidV7();
    const patNum = `UG-120100-T${Date.now().toString().slice(-5)}`;

    await tx.runInTenantContext(seplagCtx, (c) =>
      c.query(
        `INSERT INTO assets (
          id, orgao_id, ug_id, current_unit_id, patrimonial_number, is_identified,
          control_regime, identification_method, description, acquisition_value, net_book_value, status
        ) VALUES ($1,$2,$3,$4,$5,true,'PATRIMONIAL_INDIVIDUAL','ETIQUETA_QRCODE','Servidor Rack',25000.00,25000.00,'INCORPORADO_ARMAZENADO')`,
        [assetId, SEED_IDS.ORGAO_SEPLAG, SEED_IDS.UG_SEPLAG_Sede, SEED_IDS.UA_SEPLAG_PROPRIA, patNum],
      ),
    );

    // Cannot mutate patrimonial_number
    await expect(
      tx.runInTenantContext(seplagCtx, (c) =>
        c.query(`UPDATE assets SET patrimonial_number = 'ALTERADO-999' WHERE id = $1`, [assetId]),
      ),
    ).rejects.toThrow(/PATRIMONIAL_NUMBER_IMMUTABLE/);

    // Cannot reuse patrimonial_number in same UG
    await expect(
      tx.runInTenantContext(seplagCtx, (c) =>
        c.query(
          `INSERT INTO assets (
            id, orgao_id, ug_id, current_unit_id, patrimonial_number, is_identified,
            control_regime, description, acquisition_value, net_book_value, status
          ) VALUES ($1,$2,$3,$4,$5,true,'PATRIMONIAL_INDIVIDUAL','Clone Indevido',1000.00,1000.00,'INCORPORADO_ARMAZENADO')`,
          [generateUuidV7(), SEED_IDS.ORGAO_SEPLAG, SEED_IDS.UG_SEPLAG_Sede, SEED_IDS.UA_SEPLAG_PROPRIA, patNum],
        ),
      ),
    ).rejects.toThrow(/unique|duplicate/i);

    // Cannot DELETE asset (even owner blocked by trigger)
    await expect(adminPool.query(`DELETE FROM assets WHERE id = $1`, [assetId])).rejects.toThrow(
      /ASSET_DELETE_FORBIDDEN/,
    );

    // RLS: SES cannot see SEPLAG asset
    const sesSee = await tx.runInTenantContext(sesCtx, (c) =>
      c.query(`SELECT id FROM assets WHERE id = $1`, [assetId]),
    );
    expect(sesSee.rowCount).toBe(0);
  });
});
