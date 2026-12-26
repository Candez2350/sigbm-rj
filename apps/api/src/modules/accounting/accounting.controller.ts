import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  closeAccountingMonthSchema,
  partReplacementSchema,
  runDepreciationSchema,
  valuationAdjustmentSchema,
} from '@sigbm/contracts';
import { appendAuditLog } from '@sigbm/database';
import {
  Money,
  SodViolationError,
  assertValuationCommission,
  calculateMonthlyDepreciation,
  computeNetBookValue,
  evaluatePartReplacementCapitalization,
  generateUuidV7,
  type AssetStatus,
  type ControlRegime,
} from '@sigbm/domain';
import {
  CurrentAuth,
  Roles,
  parseWithZod,
  type AuthenticatedRequest,
} from '../../common/auth-context.js';
import { DatabaseService } from '../../common/database.service.js';
import { RbacPolicyGuard } from '../../common/rbac-policy.guard.js';
import { SIAFE_PORT, type SiafeContabilidadePort } from '../../ports/siafe-contabilidade.port.js';

@ApiTags('Accounting & Depreciation')
@ApiBearerAuth()
@UseGuards(RbacPolicyGuard)
@Controller('accounting')
export class AccountingController {
  constructor(
    private readonly db: DatabaseService,
    @Inject(SIAFE_PORT) private readonly siafe: SiafeContabilidadePort,
  ) {}

  @Get('depreciation-runs')
  @Roles('CONTABILIDADE_SETORIAL', 'AUDITOR_CONTROLE', 'ORGAO_CENTRAL_SISLOG', 'TITULAR_UG', 'GESTOR_BENS_MOVEIS')
  async listRuns(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(
        `SELECT * FROM depreciation_runs ORDER BY competence_year DESC, competence_month DESC`,
      );
      return res.rows;
    });
  }

  /**
   * Exclusively executed by CONTABILIDADE_SETORIAL (SoD: GESTOR_BENS_MOVEIS is blocked).
   */
  @Post('depreciation-runs')
  @Roles('CONTABILIDADE_SETORIAL')
  async runMonthlyDepreciation(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(runDepreciationSchema, body);
    const periodEnd = new Date(Date.UTC(dto.year, dto.month, 0));
    const runId = generateUuidV7();
    const refPeriod = `${dto.year}-${String(dto.month).padStart(2, '0')}`;

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const assetsRes = await client.query<{
        id: string;
        control_regime: ControlRegime;
        status: AssetStatus;
        acquisition_value: string;
        revaluation_adjustment: string;
        accumulated_depreciation: string;
        impairment_loss: string;
        residual_value: string;
        useful_life_months: number;
        available_for_use_at: Date | null;
      }>(`SELECT * FROM assets ORDER BY created_at ASC`);

      let processed = 0;
      let totalQuota = Money.zero();
      const entryInserts: Array<[string, string, string, string, string, string, string, string, string]> = [];

      for (const a of assetsRes.rows) {
        const calc = calculateMonthlyDepreciation({
          assetId: a.id,
          controlRegime: a.control_regime,
          status: a.status,
          acquisitionValue: Money.fromDecimal(a.acquisition_value),
          revaluationAdjustment: Money.fromDecimal(a.revaluation_adjustment),
          accumulatedDepreciation: Money.fromDecimal(a.accumulated_depreciation),
          impairmentLoss: Money.fromDecimal(a.impairment_loss),
          residualValue: Money.fromDecimal(a.residual_value),
          usefulLifeMonths: a.useful_life_months,
          availableForUseAt: a.available_for_use_at ? new Date(a.available_for_use_at) : null,
          referencePeriodEnd: periodEnd,
        });

        if (calc.depreciated) {
          processed++;
          totalQuota = totalQuota.add(calc.monthlyQuota);
          await client.query(
            `UPDATE assets SET accumulated_depreciation = $2, net_book_value = $3 WHERE id = $1`,
            [
              a.id,
              calc.newAccumulatedDepreciation.toDecimalString(),
              calc.newNetBookValue.toDecimalString(),
            ],
          );
          entryInserts.push([
            generateUuidV7(),
            runId,
            auth.tenantContext.orgaoId!,
            auth.tenantContext.ugId!,
            a.id,
            calc.monthlyQuota.toDecimalString(),
            calc.newAccumulatedDepreciation.toDecimalString(),
            calc.newNetBookValue.toDecimalString(),
            calc.reason,
          ]);
        }
      }

      const siafeBatch = await this.siafe.exportEventBatch({
        eventType: 'DEPRECIACAO_MENSAL',
        ugId: auth.tenantContext.ugId!,
        totalAmount: totalQuota.toDecimalString(),
        referencePeriod: refPeriod,
        payload: { processed },
      });

      await client.query(
        `INSERT INTO depreciation_runs (
          id, orgao_id, ug_id, competence_year, competence_month,
          total_assets_processed, total_depreciation_amount, siafe_export_batch_id, executed_by_user_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          runId,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          dto.year,
          dto.month,
          processed,
          totalQuota.toDecimalString(),
          siafeBatch.batchId,
          auth.userId,
        ],
      );

      for (const e of entryInserts) {
        await client.query(
          `INSERT INTO depreciation_entries (
            id, run_id, orgao_id, ug_id, asset_id, monthly_quota,
            accumulated_after, net_book_value_after, notes
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          e,
        );
      }

      await appendAuditLog(client, auth.tenantContext, {
        action: 'DEPRECIATION_RUN_EXECUTED',
        entityType: 'depreciation_runs',
        entityId: runId,
        afterJson: { refPeriod, processed, totalDepreciation: totalQuota.toDecimalString(), siafeBatchId: siafeBatch.batchId },
      });

      return {
        runId,
        referencePeriod: refPeriod,
        processed,
        totalDepreciation: totalQuota.toDecimalString(),
        siafeBatchId: siafeBatch.batchId,
      };
    });
  }

  @Post('valuation-adjustments')
  @Roles('CONTABILIDADE_SETORIAL')
  async recordValuationAdjustment(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(valuationAdjustmentSchema, body);
    try {
      assertValuationCommission(dto.commissionId);
    } catch (err) {
      if (err instanceof SodViolationError) {
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      throw err;
    }

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const aRes = await client.query<{
        id: string;
        acquisition_value: string;
        revaluation_adjustment: string;
        accumulated_depreciation: string;
        impairment_loss: string;
        net_book_value: string;
      }>(`SELECT * FROM assets WHERE id = $1`, [dto.assetId]);
      const a = aRes.rows[0];
      if (!a) throw new NotFoundException('Bem patrimonial não encontrado.');

      const delta = Money.fromDecimal(dto.amountDelta);
      const prevNbv = Money.fromDecimal(a.net_book_value);
      const newReval =
        dto.adjustmentType === 'REAVALIACAO'
          ? Money.fromDecimal(a.revaluation_adjustment).add(delta)
          : Money.fromDecimal(a.revaluation_adjustment);
      const newImpairment =
        dto.adjustmentType === 'IMPAIRMENT'
          ? Money.fromDecimal(a.impairment_loss).add(delta)
          : Money.fromDecimal(a.impairment_loss);
      const newNbv = computeNetBookValue({
        acquisitionValue: Money.fromDecimal(a.acquisition_value),
        revaluationAdjustment: newReval,
        accumulatedDepreciation: Money.fromDecimal(a.accumulated_depreciation),
        impairmentLoss: newImpairment,
      });

      const id = generateUuidV7();
      await client.query(
        `UPDATE assets SET revaluation_adjustment = $2, impairment_loss = $3, net_book_value = $4 WHERE id = $1`,
        [a.id, newReval.toDecimalString(), newImpairment.toDecimalString(), newNbv.toDecimalString()],
      );
      await client.query(
        `INSERT INTO valuation_adjustments (
          id, orgao_id, ug_id, asset_id, commission_id, adjustment_type,
          amount_delta, previous_nbv, new_nbv, justification, sei_process_number, executed_by_user_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          id,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          a.id,
          dto.commissionId,
          dto.adjustmentType,
          delta.toDecimalString(),
          prevNbv.toDecimalString(),
          newNbv.toDecimalString(),
          dto.justification,
          dto.seiProcessNumber ?? null,
          auth.userId,
        ],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: `ASSET_${dto.adjustmentType}`,
        entityType: 'valuation_adjustments',
        entityId: id,
        afterJson: { previousNbv: prevNbv.toDecimalString(), newNbv: newNbv.toDecimalString(), delta: delta.toDecimalString() },
        seiReference: dto.seiProcessNumber ?? null,
      });

      return { id, previousNbv: prevNbv.toDecimalString(), newNbv: newNbv.toDecimalString() };
    });
  }

  @Post('part-replacement')
  @Roles('CONTABILIDADE_SETORIAL')
  async evaluatePartReplacement(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(partReplacementSchema, body);
    const evalResult = evaluatePartReplacementCapitalization({
      increasesLifeOrCapacity: dto.increasesLifeOrCapacity,
      newPartCost: Money.fromDecimal(dto.newPartCost),
      replacedPartNbv: Money.fromDecimal(dto.replacedPartNbv),
    });

    if (!evalResult.shouldCapitalize) {
      return {
        capitalized: false,
        valueIncrement: '0.00',
        reason: evalResult.reason,
      };
    }

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const aRes = await client.query<{
        acquisition_value: string;
        revaluation_adjustment: string;
        accumulated_depreciation: string;
        impairment_loss: string;
        net_book_value: string;
      }>(`SELECT * FROM assets WHERE id = $1`, [dto.assetId]);
      const a = aRes.rows[0];
      if (!a) throw new NotFoundException('Bem patrimonial não encontrado.');

      const newAcq = Money.fromDecimal(a.acquisition_value).add(evalResult.valueIncrement);
      const newNbv = computeNetBookValue({
        acquisitionValue: newAcq,
        revaluationAdjustment: Money.fromDecimal(a.revaluation_adjustment),
        accumulatedDepreciation: Money.fromDecimal(a.accumulated_depreciation),
        impairmentLoss: Money.fromDecimal(a.impairment_loss),
      });

      await client.query(
        `UPDATE assets SET acquisition_value = $2, net_book_value = $3 WHERE id = $1`,
        [dto.assetId, newAcq.toDecimalString(), newNbv.toDecimalString()],
      );

      const adjId = generateUuidV7();
      await client.query(
        `INSERT INTO valuation_adjustments (
          id, orgao_id, ug_id, asset_id, adjustment_type, amount_delta, previous_nbv, new_nbv,
          justification, executed_by_user_id
        ) VALUES ($1,$2,$3,$4,'RECOMPOSICAO_PECA',$5,$6,$7,$8,$9)`,
        [
          adjId,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          dto.assetId,
          evalResult.valueIncrement.toDecimalString(),
          a.net_book_value,
          newNbv.toDecimalString(),
          dto.justification,
          auth.userId,
        ],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'ASSET_PART_CAPITALIZED',
        entityType: 'assets',
        entityId: dto.assetId,
        afterJson: { valueIncrement: evalResult.valueIncrement.toDecimalString(), newNbv: newNbv.toDecimalString() },
      });

      return {
        capitalized: true,
        valueIncrement: evalResult.valueIncrement.toDecimalString(),
        newNbv: newNbv.toDecimalString(),
        reason: evalResult.reason,
      };
    });
  }

  @Post('closures')
  @Roles('CONTABILIDADE_SETORIAL')
  async closeMonth(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(closeAccountingMonthSchema, body);
    const refPeriod = `${dto.year}-${String(dto.month).padStart(2, '0')}`;

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const totals = await client.query<{ gross: string; net: string }>(
        `SELECT COALESCE(sum(acquisition_value + revaluation_adjustment), 0)::numeric(15,2)::text AS gross,
                COALESCE(sum(net_book_value), 0)::numeric(15,2)::text AS net
         FROM assets
         WHERE status NOT IN ('BAIXADO_DEFINITIVO','BAIXADO_TRANSFERENCIA','BAIXADO_SINISTRO','BAIXADO_EMERGENCIAL_RISCO','BAIXADO_OBITO_SEMOVENTE')`,
      );
      const gross = Money.fromDecimal(totals.rows[0]?.gross ?? '0.00');
      const net = Money.fromDecimal(totals.rows[0]?.net ?? '0.00');

      const siafeBal = await this.siafe.importAccountingBalance(
        auth.tenantContext.ugId!,
        refPeriod,
        net.toDecimalString(),
      );
      const siafeNet = Money.fromDecimal(siafeBal.netBalance);
      const diff = net.subtract(siafeNet);
      const batch = await this.siafe.exportEventBatch({
        eventType: 'MOVIMENTACAO_MENSAL',
        ugId: auth.tenantContext.ugId!,
        totalAmount: net.toDecimalString(),
        referencePeriod: refPeriod,
        payload: { gross: gross.toDecimalString(), net: net.toDecimalString() },
      });

      const id = generateUuidV7();
      await client.query(
        `INSERT INTO monthly_accounting_closures (
          id, orgao_id, ug_id, competence_year, competence_month,
          physical_gross_total, physical_net_total, siafe_net_total,
          reconciliation_diff, reconciled, siafe_rmb_protocol, closed_by_user_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          id,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          dto.year,
          dto.month,
          gross.toDecimalString(),
          net.toDecimalString(),
          siafeNet.toDecimalString(),
          diff.toDecimalString(),
          diff.isZero(),
          batch.batchId,
          auth.userId,
        ],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'MONTHLY_ACCOUNTING_CLOSED',
        entityType: 'monthly_accounting_closures',
        entityId: id,
        afterJson: { refPeriod, gross: gross.toDecimalString(), net: net.toDecimalString(), siafeRmbProtocol: batch.batchId },
      });

      return {
        id,
        referencePeriod: refPeriod,
        physicalGrossTotal: gross.toDecimalString(),
        physicalNetTotal: net.toDecimalString(),
        siafeNetTotal: siafeNet.toDecimalString(),
        reconciled: diff.isZero(),
        siafeRmbProtocol: batch.batchId,
      };
    });
  }

  @Get('closures')
  @Roles('CONTABILIDADE_SETORIAL', 'AUDITOR_CONTROLE', 'ORGAO_CENTRAL_SISLOG', 'TITULAR_UG', 'GESTOR_BENS_MOVEIS')
  async listClosures(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(
        `SELECT * FROM monthly_accounting_closures ORDER BY competence_year DESC, competence_month DESC`,
      );
      return res.rows;
    });
  }
}
