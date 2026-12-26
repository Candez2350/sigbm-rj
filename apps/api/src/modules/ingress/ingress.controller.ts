import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import QRCode from 'qrcode';
import {
  createAssetEntrySchema,
  incorporateAssetSchema,
  inspectEntrySchema,
  triageEntrySchema,
} from '@sigbm/contracts';
import { appendAuditLog, type DbClient } from '@sigbm/database';
import {
  Money,
  SodViolationError,
  assertInspectionSegregation,
  calculateAcquisitionValue,
  evaluateAssetTriage,
  generateUuidV7,
  type IngressModality,
} from '@sigbm/domain';
import {
  CurrentAuth,
  Roles,
  parseWithZod,
  type AuthenticatedRequest,
} from '../../common/auth-context.js';
import { DatabaseService } from '../../common/database.service.js';
import { RbacPolicyGuard } from '../../common/rbac-policy.guard.js';
import { SlaWorkerService } from './sla-worker.service.js';

export async function allocateNextPatrimonialNumber(
  client: DbClient,
  orgaoId: string,
  ugId: string,
): Promise<string> {
  const ugRes = await client.query<{ code_ug: string | null }>(
    `SELECT code_ug FROM organizational_units WHERE id = $1`,
    [ugId],
  );
  const ugCode = (ugRes.rows[0]?.code_ug ?? 'UG').replace(/[^A-Z0-9-]/gi, '').toUpperCase();

  await client.query(
    `INSERT INTO ug_patrimonial_sequences (ug_id, orgao_id, ug_code, last_number)
     VALUES ($1, $2, $3, 0)
     ON CONFLICT (ug_id) DO NOTHING`,
    [ugId, orgaoId, ugCode],
  );

  const seqRes = await client.query<{ last_number: string }>(
    `UPDATE ug_patrimonial_sequences
     SET last_number = last_number + 1, updated_at = now()
     WHERE ug_id = $1
     RETURNING last_number`,
    [ugId],
  );

  const nextNum = String(seqRes.rows[0]?.last_number ?? '1').padStart(6, '0');
  return `${ugCode}-${nextNum}`;
}

@ApiTags('Ingress & Assets')
@ApiBearerAuth()
@UseGuards(RbacPolicyGuard)
@Controller()
export class IngressController {
  constructor(
    private readonly db: DatabaseService,
    private readonly slaWorker: SlaWorkerService,
  ) {}

  @Get('asset-entries')
  async listEntries(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(`SELECT * FROM asset_entries ORDER BY created_at DESC`);
      return res.rows;
    });
  }

  @Post('asset-entries')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'AGENTE_BENS_MOVEIS', 'ENCARREGADO_BENS_MOVEIS', 'TITULAR_UG')
  async createEntry(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(createAssetEntrySchema, body);
    const id = generateUuidV7();

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      await client.query(
        `INSERT INTO asset_entries (
          id, orgao_id, ug_id, ua_id, subunidade_id, modality, complexity, description,
          category_name, sei_process_number, invoice_number, acquired_by_unit_id,
          has_grace_period, grace_period_start_date, grace_period_end_date,
          cost_sheet_doc_id, warranty_expires_at, stage, received_by_user_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'RECEBIDO',$18)`,
        [
          id,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          auth.tenantContext.uaId ?? null,
          auth.tenantContext.subunidadeId ?? null,
          dto.modality,
          dto.complexity,
          dto.description,
          dto.categoryName ?? null,
          dto.seiProcessNumber ?? null,
          dto.invoiceNumber ?? null,
          dto.acquiredByUnitId ?? auth.tenantContext.ugId,
          dto.hasGracePeriod,
          dto.gracePeriodStartDate ?? null,
          dto.gracePeriodEndDate ?? null,
          dto.costSheetDocId ?? null,
          dto.warrantyExpiresAt ?? null,
          auth.userId,
        ],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'ASSET_ENTRY_RECEIVED',
        entityType: 'asset_entries',
        entityId: id,
        afterJson: dto,
        seiReference: dto.seiProcessNumber ?? null,
      });

      return { id, stage: 'RECEBIDO', ...dto };
    });
  }

  @Post('asset-entries/:id/triage')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'AGENTE_BENS_MOVEIS', 'TITULAR_UG')
  async triageEntry(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(triageEntrySchema, body);
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const entryRes = await client.query<{
        id: string;
        modality: IngressModality;
        category_name: string | null;
        acquired_by_unit_id: string | null;
        has_grace_period: boolean;
        grace_period_start_date: Date | null;
        grace_period_end_date: Date | null;
        cost_sheet_doc_id: string | null;
        description: string;
      }>(`SELECT * FROM asset_entries WHERE id = $1`, [id]);
      const entry = entryRes.rows[0];
      if (!entry) throw new NotFoundException('Registro de ingresso não encontrado.');

      const paramRes = await client.query<{ param_value: { amount: string } }>(
        `SELECT param_value FROM sislog_parameters WHERE param_key = 'LOW_VALUE_THRESHOLD_BRL'`,
      );
      const threshold = Money.fromDecimal(paramRes.rows[0]?.param_value.amount ?? '1200.00');

      const unitRes = await client.query<{ is_rented_property: boolean }>(
        `SELECT is_rented_property FROM organizational_units WHERE id = $1`,
        [entry.acquired_by_unit_id ?? auth.tenantContext.ugId],
      );
      const isRentedProperty = unitRes.rows[0]?.is_rented_property ?? false;

      const acquisitionValue = calculateAcquisitionValue({
        purchasePrice: Money.fromDecimal(dto.purchasePrice),
        nonRecoverableTaxes: Money.fromDecimal(dto.nonRecoverableTaxes),
        discounts: Money.fromDecimal(dto.discounts),
        directSetupCosts: Money.fromDecimal(dto.directSetupCosts),
        dismantlingObligationCost: Money.fromDecimal(dto.dismantlingObligationCost),
      });

      let result;
      try {
        result = evaluateAssetTriage({
          modality: entry.modality,
          isNewAcquisition: dto.isNewAcquisition,
          alreadyIncorporated: dto.alreadyIncorporated,
          consumptionCriteria: dto.consumptionCriteria,
          acquisitionValue,
          lowValueThreshold: threshold,
          isRelevantToUg: dto.isRelevantToUg,
          lowValueGestorSeiValidation: dto.lowValueGestorSeiValidation ?? null,
          categoryName: entry.category_name,
          isRentedProperty,
          isComponentIncorporatedInBuilding: dto.isComponentIncorporatedInBuilding,
          hasGracePeriod: entry.has_grace_period,
          gracePeriodStartDate: entry.grace_period_start_date
            ? new Date(entry.grace_period_start_date)
            : null,
          gracePeriodEndDate: entry.grace_period_end_date
            ? new Date(entry.grace_period_end_date)
            : null,
          hasCostSheetDoc: Boolean(entry.cost_sheet_doc_id),
        });
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }

      const nextStage =
        result.outcome === 'CONSUMO_RECLASSIFICADO'
          ? 'CONSUMO'
          : result.outcome === 'RELACAO_CARGA_SIMPLIFICADA'
            ? 'RELACAO_CARGA'
            : undefined;

      await client.query(
        `UPDATE asset_entries
         SET triage_outcome = $2,
             triage_details = $3,
             requires_reevaluation = $4,
             stage = COALESCE($5, stage)
         WHERE id = $1`,
        [
          id,
          result.outcome,
          JSON.stringify({ ...result, acquisitionValue: acquisitionValue.toDecimalString() }),
          result.requiresReevaluationBeforeIncorporation,
          nextStage ?? null,
        ],
      );

      if (result.outcome === 'RELACAO_CARGA_SIMPLIFICADA' && dto.lowValueGestorSeiValidation) {
        await client.query(
          `INSERT INTO simplified_charge_items (
            id, orgao_id, ug_id, ua_id, subunidade_id, entry_id, description,
            quantity, unit_value, sei_validation_ref, validated_by_user_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [
            generateUuidV7(),
            auth.tenantContext.orgaoId,
            auth.tenantContext.ugId,
            auth.tenantContext.uaId ?? null,
            auth.tenantContext.subunidadeId ?? null,
            id,
            entry.description,
            dto.quantity,
            acquisitionValue.toDecimalString(),
            dto.lowValueGestorSeiValidation,
            auth.userId,
          ],
        );
      }

      await appendAuditLog(client, auth.tenantContext, {
        action: 'ASSET_ENTRY_TRIAGED',
        entityType: 'asset_entries',
        entityId: id,
        afterJson: result,
        seiReference: dto.lowValueGestorSeiValidation ?? null,
      });

      return { entryId: id, acquisitionValue: acquisitionValue.toDecimalString(), ...result };
    });
  }

  @Post('asset-entries/:id/inspect')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'MEMBRO_COMISSAO', 'TITULAR_UG', 'AGENTE_BENS_MOVEIS')
  async inspectEntry(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(inspectEntrySchema, body);
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const entryRes = await client.query<{
        id: string;
        complexity: 'BAIXA' | 'MEDIA' | 'ALTA';
        received_by_user_id: string;
      }>(`SELECT id, complexity, received_by_user_id FROM asset_entries WHERE id = $1`, [id]);
      const entry = entryRes.rows[0];
      if (!entry) throw new NotFoundException('Registro de ingresso não encontrado.');

      try {
        assertInspectionSegregation({
          complexity: entry.complexity,
          receiverUserId: entry.received_by_user_id,
          inspectorUserId: auth.userId,
          commissionId: dto.commissionId ?? null,
        });
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }

      const stage = dto.approved ? 'VISTORIADO' : 'REJEITADO';
      await client.query(
        `UPDATE asset_entries
         SET stage = $2, inspected_by_user_id = $3, inspection_commission_id = $4, inspected_at = now()
         WHERE id = $1`,
        [id, stage, auth.userId, dto.commissionId ?? null],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'ASSET_ENTRY_INSPECTED',
        entityType: 'asset_entries',
        entityId: id,
        afterJson: { stage, commissionId: dto.commissionId ?? null, notes: dto.notes ?? null },
      });

      return { id, stage };
    });
  }

  @Post('asset-entries/:id/accept')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'TITULAR_UG')
  async acceptEntry(
    @Param('id') id: string,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query<{ stage: string }>(
        `SELECT stage FROM asset_entries WHERE id = $1`,
        [id],
      );
      if (!res.rows[0]) throw new NotFoundException('Registro de ingresso não encontrado.');
      if (res.rows[0].stage !== 'VISTORIADO') {
        throw new BadRequestException({
          code: 'ENTRY_NOT_INSPECTED',
          message: 'A aceitação exige vistoria prévia aprovada (Art. 37).',
        });
      }

      await client.query(
        `UPDATE asset_entries SET stage = 'ACEITO', accepted_by_user_id = $2, accepted_at = now() WHERE id = $1`,
        [id, auth.userId],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'ASSET_ENTRY_ACCEPTED',
        entityType: 'asset_entries',
        entityId: id,
        afterJson: { stage: 'ACEITO' },
      });

      return { id, stage: 'ACEITO' };
    });
  }

  @Get('assets')
  async listAssets(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(`SELECT * FROM assets ORDER BY created_at DESC`);
      return res.rows;
    });
  }

  @Get('assets/:id')
  async getAsset(
    @Param('id') id: string,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(`SELECT * FROM assets WHERE id = $1`, [id]);
      if (!res.rows[0]) throw new NotFoundException('Bem patrimonial não encontrado.');
      return res.rows[0];
    });
  }

  @Post('assets/incorporate')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'TITULAR_UG')
  async incorporateAsset(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(incorporateAssetSchema, body);
    const assetId = generateUuidV7();
    const orgaoId = auth.tenantContext.orgaoId!;
    const ugId = auth.tenantContext.ugId!;

    const acquisitionValue = calculateAcquisitionValue({
      purchasePrice: Money.fromDecimal(dto.purchasePrice),
      nonRecoverableTaxes: Money.fromDecimal(dto.nonRecoverableTaxes),
      discounts: Money.fromDecimal(dto.discounts),
      directSetupCosts: Money.fromDecimal(dto.directSetupCosts),
      dismantlingObligationCost: Money.fromDecimal(dto.dismantlingObligationCost),
    });

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const patrimonialNumber = await allocateNextPatrimonialNumber(client, orgaoId, ugId);
      const qrPayload = `SIGBM-RJ|${assetId}|${patrimonialNumber}`;
      const qrSvg = await QRCode.toString(qrPayload, { type: 'svg' });

      await client.query(
        `INSERT INTO assets (
          id, orgao_id, ug_id, ua_id, subunidade_id, current_unit_id, physical_location_id,
          entry_id, patrimonial_number, is_identified, control_regime, identification_method,
          is_cultural_asset, is_livestock, is_exclusive_use, is_art_work,
          is_hazardous_waste, requires_inutilization_term, description, measurements,
          color, material, brand, model, serial_number, expense_nature, accounting_account,
          purchase_price, non_recoverable_taxes, discounts, direct_setup_costs,
          dismantling_obligation_cost, acquisition_value, net_book_value,
          useful_life_months, residual_value, acquired_at, available_for_use_at,
          conservation_state, functional_condition, status, qr_code_payload
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,true,'PATRIMONIAL_INDIVIDUAL',$10,
          $11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,
          $26,$27,$28,$29,$30,$31,$31,$32,$33,COALESCE($34::date, current_date),$35::date,
          $36,'ARMAZENADO','INCORPORADO_ARMAZENADO',$37
        )`,
        [
          assetId,
          orgaoId,
          ugId,
          auth.tenantContext.uaId ?? null,
          auth.tenantContext.subunidadeId ?? null,
          dto.currentUnitId,
          dto.physicalLocationId ?? null,
          dto.entryId ?? null,
          patrimonialNumber,
          dto.identificationMethod,
          dto.isCulturalAsset,
          dto.isLivestock,
          dto.isExclusiveUse,
          dto.isArtWork,
          dto.isHazardousWaste,
          dto.requiresInutilizationTerm,
          dto.description,
          dto.measurements ?? null,
          dto.color ?? null,
          dto.material ?? null,
          dto.brand ?? null,
          dto.model ?? null,
          dto.serialNumber ?? null,
          dto.expenseNature ?? null,
          dto.accountingAccount ?? null,
          dto.purchasePrice,
          dto.nonRecoverableTaxes,
          dto.discounts,
          dto.directSetupCosts,
          dto.dismantlingObligationCost,
          acquisitionValue.toDecimalString(),
          dto.usefulLifeMonths,
          dto.residualValue,
          dto.acquiredAt ?? null,
          dto.availableForUseAt ?? null,
          dto.conservationState,
          qrPayload,
        ],
      );

      await client.query(
        `INSERT INTO asset_lifecycle_events (
          id, asset_id, orgao_id, ug_id, event_type, from_status, to_status, actor_id, payload
        ) VALUES ($1,$2,$3,$4,'INCORPORATED','ALMOXARIFADO_AGUARDANDO_INCORPORACAO','INCORPORADO_ARMAZENADO',$5,$6)`,
        [
          generateUuidV7(),
          assetId,
          orgaoId,
          ugId,
          auth.userId,
          JSON.stringify({ patrimonialNumber, acquisitionValue: acquisitionValue.toDecimalString() }),
        ],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'ASSET_INCORPORATED',
        entityType: 'assets',
        entityId: assetId,
        afterJson: {
          patrimonialNumber,
          acquisitionValue: acquisitionValue.toDecimalString(),
          status: 'INCORPORADO_ARMAZENADO',
        },
      });

      return {
        id: assetId,
        patrimonialNumber,
        acquisitionValue: acquisitionValue.toDecimalString(),
        status: 'INCORPORADO_ARMAZENADO',
        qrCodePayload: qrPayload,
        qrCodeSvg: qrSvg,
      };
    });
  }

  @Get('sla-alerts')
  async listSlaAlerts(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(`SELECT * FROM sla_alerts ORDER BY due_date ASC`);
      return res.rows;
    });
  }

  @Post('sla-alerts/evaluate')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'TITULAR_UG')
  async triggerSlaEvaluation(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.slaWorker.evaluateUgSlas(auth.tenantContext, new Date());
  }
}
