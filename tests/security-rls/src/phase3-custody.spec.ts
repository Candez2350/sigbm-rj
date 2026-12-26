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

describe('Phase 3 — Dual Custody, Nada Consta SoD & RLS', () => {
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

  it('blocks sender_user_id === receiver_user_id at database CHECK constraint (Art. 53)', async () => {
    const assetId = generateUuidV7();
    await tx.runInTenantContext(seplagCtx, (c) =>
      c.query(
        `INSERT INTO assets (
          id, orgao_id, ug_id, current_unit_id, patrimonial_number, is_identified,
          control_regime, description, acquisition_value, net_book_value, status
        ) VALUES ($1,$2,$3,$4,$5,true,'PATRIMONIAL_INDIVIDUAL','Impressora',3000.00,3000.00,'INCORPORADO_ARMAZENADO')`,
        [assetId, SEED_IDS.ORGAO_SEPLAG, SEED_IDS.UG_SEPLAG_Sede, SEED_IDS.UA_SEPLAG_PROPRIA, `UG-M-${Date.now().toString().slice(-6)}`],
      ),
    );

    await expect(
      tx.runInTenantContext(seplagCtx, (c) =>
        c.query(
          `INSERT INTO movements (
            id, orgao_id, ug_id, asset_id, movement_type, from_unit_id, to_unit_id,
            sender_user_id, receiver_user_id
          ) VALUES ($1,$2,$3,$4,'REMANEJAMENTO',$5,$6,$7,$7)`,
          [
            generateUuidV7(),
            SEED_IDS.ORGAO_SEPLAG,
            SEED_IDS.UG_SEPLAG_Sede,
            assetId,
            SEED_IDS.UA_SEPLAG_PROPRIA,
            SEED_IDS.SUB_SEPLAG_TIC,
            SEED_IDS.USER_GESTOR_SEPLAG,
          ],
        ),
      ),
    ).rejects.toThrow(/chk_movement_dual_custody/);
  });

  it('blocks self-issued Nada Consta and isolates transfers via RLS (Arts. 10-12)', async () => {
    const transferId = generateUuidV7();
    await tx.runInTenantContext(seplagCtx, (c) =>
      c.query(
        `INSERT INTO responsibility_transfers (
          id, orgao_id, ug_id, unit_id, outgoing_user_id, incoming_user_id,
          outgoing_role, reason, due_date
        ) VALUES ($1,$2,$3,$4,$5,$6,'AGENTE_BENS_MOVEIS','Desligamento',current_date + 30)`,
        [
          transferId,
          SEED_IDS.ORGAO_SEPLAG,
          SEED_IDS.UG_SEPLAG_Sede,
          SEED_IDS.UA_SEPLAG_PROPRIA,
          SEED_IDS.USER_AGENTE_SEPLAG,
          SEED_IDS.USER_SUBSTITUTO_SEPLAG,
        ],
      ),
    );

    await expect(
      tx.runInTenantContext(seplagCtx, (c) =>
        c.query(
          `INSERT INTO clearance_certificates (
            id, orgao_id, ug_id, transfer_id, user_id, issued_by_user_id,
            pdf_sha256_hash, verification_code
          ) VALUES ($1,$2,$3,$4,$5,$5,'abc','RJ-SELF-${Date.now()}')`,
          [
            generateUuidV7(),
            SEED_IDS.ORGAO_SEPLAG,
            SEED_IDS.UG_SEPLAG_Sede,
            transferId,
            SEED_IDS.USER_AGENTE_SEPLAG,
          ],
        ),
      ),
    ).rejects.toThrow(/chk_clearance_not_self/);

    // RLS: SES cannot see SEPLAG transfer
    const sesSee = await tx.runInTenantContext(sesCtx, (c) =>
      c.query(`SELECT id FROM responsibility_transfers WHERE id = $1`, [transferId]),
    );
    expect(sesSee.rowCount).toBe(0);
  });
});
