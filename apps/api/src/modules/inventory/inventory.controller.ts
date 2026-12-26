import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  closeInventorySchema,
  createIncidentSchema,
  openInventorySchema,
  recoverAssetSchema,
  syncInventorySchema,
} from '@sigbm/contracts';
import { appendAuditLog } from '@sigbm/database';
import {
  CalendarDeadlineService,
  Money,
  SodViolationError,
  assertInventoryTermTenFields,
  assertLivestockDeathDocumentation,
  assertRecoveredAssetLineage,
  generateUuidV7,
  validateConservationState,
  type InventoryType,
} from '@sigbm/domain';
import { generateTermoInventarioPdf } from '@sigbm/pdf-templates';
import {
  CurrentAuth,
  Roles,
  parseWithZod,
  type AuthenticatedRequest,
} from '../../common/auth-context.js';
import { DatabaseService } from '../../common/database.service.js';
import { RbacPolicyGuard } from '../../common/rbac-policy.guard.js';
import { SEI_RJ_PORT, type SeiRjPort } from '../../ports/sei-rj.port.js';
import { allocateNextPatrimonialNumber } from '../ingress/ingress.controller.js';

@ApiTags('Inventories & Incidents')
@ApiBearerAuth()
@UseGuards(RbacPolicyGuard)
@Controller()
export class InventoryController {
  constructor(
    private readonly db: DatabaseService,
    @Inject(SEI_RJ_PORT) private readonly sei: SeiRjPort,
  ) {}

  @Get('inventories')
  async listInventories(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(`SELECT * FROM inventories ORDER BY created_at DESC`);
      return res.rows;
    });
  }

  @Post('inventories')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'TITULAR_UG', 'AUDITOR_CONTROLE')
  async openInventory(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(openInventorySchema, body);
    const id = generateUuidV7();
    const refDate =
      dto.inventoryType === 'ANUAL'
        ? CalendarDeadlineService.annualInventoryDeadline(dto.fiscalYear).toISOString().slice(0, 10)
        : (dto.referenceDate ?? new Date().toISOString().slice(0, 10));

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const commRes = await client.query<{ id: string; doerj_act_number: string }>(
        `SELECT id, doerj_act_number FROM commissions WHERE id = $1 AND status = 'ACTIVE'`,
        [dto.commissionId],
      );
      if (!commRes.rows[0]) {
        throw new BadRequestException({
          code: 'COMMISSION_NOT_FOUND',
          message: 'Comissão de Inventário ativa obrigatória (Arts. 56 e 59).',
        });
      }

      const expectedRes = await client.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM assets
         WHERE status NOT IN ('BAIXADO_DEFINITIVO','BAIXADO_TRANSFERENCIA','BAIXADO_SINISTRO','BAIXADO_EMERGENCIAL_RISCO','BAIXADO_OBITO_SEMOVENTE')`,
      );
      const seiProc = await this.sei.createProcess(
        `Inventário ${dto.inventoryType} ${dto.fiscalYear}`,
        '120100',
      );

      await client.query(
        `INSERT INTO inventories (
          id, orgao_id, ug_id, ua_id, subunidade_id, target_unit_id, commission_id,
          inventory_type, reference_date, fiscal_year, status, total_expected,
          sei_process_number, opened_by_user_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'EM_COLETA',$11,$12,$13)`,
        [
          id,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          auth.tenantContext.uaId ?? null,
          auth.tenantContext.subunidadeId ?? null,
          dto.targetUnitId,
          dto.commissionId,
          dto.inventoryType,
          refDate,
          dto.fiscalYear,
          expectedRes.rows[0]?.cnt ?? 0,
          seiProc.seiProcessNumber,
          auth.userId,
        ],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'INVENTORY_OPENED',
        entityType: 'inventories',
        entityId: id,
        afterJson: { ...dto, referenceDate: refDate, seiProcessNumber: seiProc.seiProcessNumber },
        seiReference: seiProc.seiProcessNumber,
      });

      return { id, status: 'EM_COLETA', referenceDate: refDate, seiProcessNumber: seiProc.seiProcessNumber };
    });
  }

  @Get('inventories/:id/items')
  async listItems(
    @Param('id') id: string,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(
        `SELECT * FROM inventory_items WHERE inventory_id = $1 ORDER BY collected_at DESC`,
        [id],
      );
      return res.rows;
    });
  }

  @Post('inventories/:id/sync')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'AGENTE_BENS_MOVEIS', 'ENCARREGADO_BENS_MOVEIS', 'MEMBRO_COMISSAO')
  async syncOfflineItems(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(syncInventorySchema, body);
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const invRes = await client.query<{ id: string; status: string }>(
        `SELECT id, status FROM inventories WHERE id = $1`,
        [id],
      );
      if (!invRes.rows[0]) throw new NotFoundException('Inventário não encontrado.');
      if (invRes.rows[0].status === 'FECHADO') {
        throw new BadRequestException('Inventário já encerrado.');
      }

      let syncedCount = 0;
      let duplicateCount = 0;
      const warnings: string[] = [];

      for (const item of dto.items) {
        if (item.assetId && item.conservationState) {
          const assetRes = await client.query<{ acquired_at: Date }>(
            `SELECT acquired_at FROM assets WHERE id = $1`,
            [item.assetId],
          );
          if (assetRes.rows[0]) {
            const check = validateConservationState(
              item.conservationState,
              new Date(assetRes.rows[0].acquired_at),
            );
            if (!check.valid) {
              throw new BadRequestException({
                code: 'CONSERVATION_ART20_INVALID',
                message: check.reason,
                suggestedState: check.suggestedState,
              });
            }
          }
        }

        const insertRes = await client.query(
          `INSERT INTO inventory_items (
            id, inventory_id, orgao_id, ug_id, ua_id, subunidade_id, client_mutation_id,
            asset_id, patrimonial_number_scanned, unit_id, finding_status,
            conservation_state, functional_condition, justification, photo_base64,
            collected_by_user_id, collected_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,COALESCE($17::timestamptz, now()))
          ON CONFLICT (client_mutation_id) DO NOTHING`,
          [
            generateUuidV7(),
            id,
            auth.tenantContext.orgaoId,
            auth.tenantContext.ugId,
            auth.tenantContext.uaId ?? null,
            auth.tenantContext.subunidadeId ?? null,
            item.clientMutationId,
            item.assetId ?? null,
            item.patrimonialNumberScanned ?? null,
            item.unitId,
            item.findingStatus,
            item.conservationState ?? null,
            item.functionalCondition ?? null,
            item.justification ?? null,
            item.photoBase64 ?? null,
            auth.userId,
            item.collectedAt ?? null,
          ],
        );

        if ((insertRes.rowCount ?? 0) > 0) {
          syncedCount++;
        } else {
          duplicateCount++;
        }
      }

      await appendAuditLog(client, auth.tenantContext, {
        action: 'INVENTORY_OFFLINE_SYNCED',
        entityType: 'inventories',
        entityId: id,
        afterJson: { syncedCount, duplicateCount, warnings },
      });

      return { inventoryId: id, syncedCount, duplicateCount, warnings };
    });
  }

  @Post('inventories/:id/close')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'TITULAR_UG')
  async closeInventory(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(closeInventorySchema, body);
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const invRes = await client.query<{
        id: string;
        inventory_type: InventoryType;
        commission_id: string;
        reference_date: Date;
        total_expected: number;
        sei_process_number: string | null;
      }>(`SELECT * FROM inventories WHERE id = $1`, [id]);
      const inv = invRes.rows[0];
      if (!inv) throw new NotFoundException('Inventário não encontrado.');

      const commRes = await client.query<{ doerj_act_number: string }>(
        `SELECT doerj_act_number FROM commissions WHERE id = $1`,
        [inv.commission_id],
      );
      const commissionAct = commRes.rows[0]?.doerj_act_number ?? '';

      const itemsRes = await client.query<{
        id: string;
        asset_id: string | null;
        unit_id: string;
        finding_status: 'LOCALIZADO' | 'ACHADO' | 'EXTRAVIADO';
        justification: string | null;
        patrimonial_number_scanned: string | null;
      }>(`SELECT * FROM inventory_items WHERE inventory_id = $1`, [id]);

      const totalLocated = itemsRes.rows.filter((i) => i.finding_status === 'LOCALIZADO').length;
      const foundItems = itemsRes.rows.filter((i) => i.finding_status === 'ACHADO');
      const missingItems = itemsRes.rows.filter(
        (i) => i.finding_status === 'EXTRAVIADO' && (!i.justification || i.justification.trim().length === 0),
      );

      // Subtotals by unit (Art. 59)
      const subtotalsByUnit: Record<string, { located: number; found: number; missing: number }> = {};
      for (const item of itemsRes.rows) {
        const entry = subtotalsByUnit[item.unit_id] ?? { located: 0, found: 0, missing: 0 };
        if (item.finding_status === 'LOCALIZADO') entry.located++;
        if (item.finding_status === 'ACHADO') entry.found++;
        if (item.finding_status === 'EXTRAVIADO') entry.missing++;
        subtotalsByUnit[item.unit_id] = entry;
      }

      const totalsRes = await client.query<{ gross: string; net: string }>(
        `SELECT COALESCE(sum(acquisition_value), 0)::numeric(15,2)::text AS gross,
                COALESCE(sum(net_book_value), 0)::numeric(15,2)::text AS net
         FROM assets
         WHERE status NOT IN ('BAIXADO_DEFINITIVO','BAIXADO_TRANSFERENCIA','BAIXADO_SINISTRO','BAIXADO_EMERGENCIAL_RISCO','BAIXADO_OBITO_SEMOVENTE')`,
      );
      const totalGrossValue = Money.fromDecimal(totalsRes.rows[0]?.gross ?? '0.00').toDecimalString();
      const totalNetValue = Money.fromDecimal(totalsRes.rows[0]?.net ?? '0.00').toDecimalString();
      const refDateStr = new Date(inv.reference_date).toISOString().slice(0, 10);

      try {
        assertInventoryTermTenFields({
          inventoryType: inv.inventory_type,
          commissionActNumber: commissionAct,
          referenceDate: refDateStr,
          totalExpected: inv.total_expected,
          totalLocated,
          totalFound: foundItems.length,
          totalMissing: missingItems.length,
          totalGrossValue,
          totalNetValue,
          observations: dto.observations,
        });
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }

      // Auto-create ACHADOS ingress entries (Art. 36)
      let achadosCreated = 0;
      for (const f of foundItems) {
        await client.query(
          `INSERT INTO asset_entries (
            id, orgao_id, ug_id, ua_id, subunidade_id, modality, complexity,
            description, sei_process_number, received_by_user_id, stage
          ) VALUES ($1,$2,$3,$4,$5,'ACHADOS','BAIXA',$6,$7,$8,'RECEBIDO')`,
          [
            generateUuidV7(),
            auth.tenantContext.orgaoId,
            auth.tenantContext.ugId,
            auth.tenantContext.uaId ?? null,
            auth.tenantContext.subunidadeId ?? null,
            `Achado em inventário (${f.patrimonial_number_scanned ?? 'sem placa'})`,
            inv.sei_process_number,
            auth.userId,
          ],
        );
        achadosCreated++;
      }

      // Auto-create incident reports for unjustified missing items -> Corregedoria (Arts. 62, 64 §3º)
      let incidentsCreated = 0;
      for (const m of missingItems) {
        if (!m.asset_id) continue;
        const seiInc = await this.sei.createProcess(`Apuração de Extravio Inventário`, '120100');
        await this.sei.dispatchProcess(
          seiInc.seiProcessNumber,
          'CORREGEDORIA',
          `Item não localizado no inventário ${id} sem justificativa aceita.`,
        );
        await client.query(
          `INSERT INTO incident_reports (
            id, orgao_id, ug_id, ua_id, subunidade_id, asset_id, inventory_id,
            incident_type, description, corregedoria_sei_process, status, reported_by_user_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,'EXTRAVIO',$8,$9,'EM_APURACAO',$10)`,
          [
            generateUuidV7(),
            auth.tenantContext.orgaoId,
            auth.tenantContext.ugId,
            auth.tenantContext.uaId ?? null,
            auth.tenantContext.subunidadeId ?? null,
            m.asset_id,
            id,
            'Item não localizado no inventário sem justificativa aceita.',
            seiInc.seiProcessNumber,
            auth.userId,
          ],
        );
        await client.query(`UPDATE assets SET status = 'EM_APURACAO_SINISTRO' WHERE id = $1`, [
          m.asset_id,
        ]);
        incidentsCreated++;
      }

      const pdf = await generateTermoInventarioPdf({
        ugName: 'Unidade Gestora ERJ',
        inventoryType: inv.inventory_type,
        commissionAct,
        referenceDate: refDateStr,
        totalExpected: inv.total_expected,
        totalLocated,
        totalFound: foundItems.length,
        totalMissing: missingItems.length,
        totalGrossValue,
        totalNetValue,
        observations: dto.observations,
        seiProcessNumber: inv.sei_process_number,
      });

      await client.query(
        `UPDATE inventories
         SET status = 'FECHADO',
             third_party_report_ref = COALESCE($2, third_party_report_ref),
             third_party_imported_at = CASE WHEN $2 IS NOT NULL THEN now() ELSE third_party_imported_at END,
             total_located = $3,
             total_found = $4,
             total_missing = $5,
             total_gross_value = $6,
             total_net_value = $7,
             observations = $8,
             subtotals_by_unit = $9,
             pdf_sha256_hash = $10,
             verification_code = $11,
             closed_by_user_id = $12,
             closed_at = now()
         WHERE id = $1`,
        [
          id,
          dto.thirdPartyReportRef ?? null,
          totalLocated,
          foundItems.length,
          missingItems.length,
          totalGrossValue,
          totalNetValue,
          dto.observations,
          JSON.stringify(subtotalsByUnit),
          pdf.sha256Hash,
          pdf.verificationCode,
          auth.userId,
        ],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'INVENTORY_CLOSED',
        entityType: 'inventories',
        entityId: id,
        afterJson: {
          totalLocated,
          achadosCreated,
          incidentsCreated,
          pdfSha256Hash: pdf.sha256Hash,
          verificationCode: pdf.verificationCode,
        },
        seiReference: inv.sei_process_number,
      });

      return {
        id,
        status: 'FECHADO',
        totalLocated,
        achadosCreated,
        incidentsCreated,
        subtotalsByUnit,
        pdfSha256Hash: pdf.sha256Hash,
        verificationCode: pdf.verificationCode,
      };
    });
  }

  @Get('incidents')
  async listIncidents(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(`SELECT * FROM incident_reports ORDER BY created_at DESC`);
      return res.rows;
    });
  }

  @Post('incidents')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'AGENTE_BENS_MOVEIS', 'TITULAR_UG')
  async createIncident(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(createIncidentSchema, body);
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const assetRes = await client.query<{ id: string; is_livestock: boolean }>(
        `SELECT id, is_livestock FROM assets WHERE id = $1`,
        [dto.assetId],
      );
      const asset = assetRes.rows[0];
      if (!asset) throw new NotFoundException('Bem patrimonial não encontrado.');

      if (dto.incidentType === 'OBITO_SEMOVENTE') {
        try {
          assertLivestockDeathDocumentation({
            isLivestock: asset.is_livestock,
            veterinaryReportDocId: dto.veterinaryReportDocId ?? null,
          });
        } catch (err) {
          if (err instanceof SodViolationError) {
            throw new BadRequestException({ code: err.code, message: err.message });
          }
          throw err;
        }
      }

      const id = generateUuidV7();
      const seiProc = await this.sei.createProcess(`Sinistro ${dto.incidentType}`, '120100');
      if (dto.incidentType !== 'OBITO_SEMOVENTE') {
        await this.sei.dispatchProcess(seiProc.seiProcessNumber, 'CORREGEDORIA', dto.description);
      }

      await client.query(
        `INSERT INTO incident_reports (
          id, orgao_id, ug_id, ua_id, subunidade_id, asset_id, incident_type, description,
          police_report_number, veterinary_report_doc_id, corregedoria_sei_process, status, reported_by_user_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          id,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          auth.tenantContext.uaId ?? null,
          auth.tenantContext.subunidadeId ?? null,
          dto.assetId,
          dto.incidentType,
          dto.description,
          dto.policeReportNumber ?? null,
          dto.veterinaryReportDocId ?? null,
          seiProc.seiProcessNumber,
          dto.incidentType === 'OBITO_SEMOVENTE' ? 'BAIXADO' : 'EM_APURACAO',
          auth.userId,
        ],
      );

      await client.query(
        `UPDATE assets SET status = $2 WHERE id = $1`,
        [dto.assetId, dto.incidentType === 'OBITO_SEMOVENTE' ? 'BAIXADO_OBITO_SEMOVENTE' : 'EM_APURACAO_SINISTRO'],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'INCIDENT_REPORTED',
        entityType: 'incident_reports',
        entityId: id,
        afterJson: { ...dto, seiProcessNumber: seiProc.seiProcessNumber },
        seiReference: seiProc.seiProcessNumber,
      });

      return { id, seiProcessNumber: seiProc.seiProcessNumber };
    });
  }

  @Post('incidents/:id/recover')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'TITULAR_UG')
  async recoverAsset(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(recoverAssetSchema, body);
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const incRes = await client.query<{ asset_id: string }>(
        `SELECT asset_id FROM incident_reports WHERE id = $1`,
        [id],
      );
      const inc = incRes.rows[0];
      if (!inc) throw new NotFoundException('Ocorrência não encontrada.');

      const oldAssetRes = await client.query<{
        id: string;
        patrimonial_number: string;
        description: string;
        current_unit_id: string;
        net_book_value: string;
      }>(`SELECT id, patrimonial_number, description, current_unit_id, net_book_value FROM assets WHERE id = $1`, [
        inc.asset_id,
      ]);
      const oldAsset = oldAssetRes.rows[0]!;

      const newPatNum = await allocateNextPatrimonialNumber(
        client,
        auth.tenantContext.orgaoId!,
        auth.tenantContext.ugId!,
      );
      assertRecoveredAssetLineage({
        previousPatrimonialNumber: oldAsset.patrimonial_number,
        newPatrimonialNumber: newPatNum,
        parentAssetId: oldAsset.id,
      });

      const newAssetId = generateUuidV7();
      await client.query(
        `INSERT INTO assets (
          id, orgao_id, ug_id, current_unit_id, parent_asset_id, patrimonial_number,
          is_identified, control_regime, identification_method, description,
          acquisition_value, net_book_value, status, qr_code_payload
        ) VALUES ($1,$2,$3,$4,$5,$6,true,'PATRIMONIAL_INDIVIDUAL','ETIQUETA_QRCODE',$7,$8,$8,'INCORPORADO_ARMAZENADO',$9)`,
        [
          newAssetId,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          oldAsset.current_unit_id,
          oldAsset.id,
          newPatNum,
          dto.description ?? `${oldAsset.description} (Recuperado)`,
          oldAsset.net_book_value,
          `SIGBM-RJ|${newAssetId}|${newPatNum}`,
        ],
      );

      await client.query(
        `UPDATE incident_reports SET status = 'RECUPERADO', recovered_asset_id = $2 WHERE id = $1`,
        [id, newAssetId],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'ASSET_RECOVERED_NEW_NUMBER',
        entityType: 'assets',
        entityId: newAssetId,
        afterJson: {
          parentAssetId: oldAsset.id,
          previousPatrimonialNumber: oldAsset.patrimonial_number,
          newPatrimonialNumber: newPatNum,
        },
      });

      return {
        incidentId: id,
        newAssetId,
        newPatrimonialNumber: newPatNum,
        parentAssetId: oldAsset.id,
      };
    });
  }
}
