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
  definitiveWriteoffSchema,
  expressShowcaseInterestSchema,
  initiateDisposalSchema,
  laudDisposalSchema,
} from '@sigbm/contracts';
import { appendAuditLog } from '@sigbm/database';
import {
  CalendarDeadlineService,
  Money,
  STATUTORY_SLAS,
  SodViolationError,
  assertAuthorizationAuthority,
  assertDiscardChecklist,
  assertElectionYearDonationAllowed,
  assertFourDistinctDisposalSignatures,
  assertPublicExchangeOnly,
  assertShowcaseMinimumDuration,
  classifyInservibleBy50PercentRule,
  generateUuidV7,
  isTransitoryAccountExpired,
  requiresGovernorApproval,
  type DisposalDestination,
  type InservibleSubtype,
} from '@sigbm/domain';
import { generateTermoInutilizacaoPdf } from '@sigbm/pdf-templates';
import {
  CurrentAuth,
  RequireStepUp,
  Roles,
  parseWithZod,
  type AuthenticatedRequest,
} from '../../common/auth-context.js';
import { DatabaseService } from '../../common/database.service.js';
import { RbacPolicyGuard } from '../../common/rbac-policy.guard.js';
import { SEI_RJ_PORT, type SeiRjPort } from '../../ports/sei-rj.port.js';
import { SIAFE_PORT, type SiafeContabilidadePort } from '../../ports/siafe-contabilidade.port.js';

@ApiTags('Disposal & Sislog Showcase')
@ApiBearerAuth()
@UseGuards(RbacPolicyGuard)
@Controller()
export class DisposalController {
  constructor(
    private readonly db: DatabaseService,
    @Inject(SEI_RJ_PORT) private readonly sei: SeiRjPort,
    @Inject(SIAFE_PORT) private readonly siafe: SiafeContabilidadePort,
  ) {}

  @Get('disposals')
  async listDisposals(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(`SELECT * FROM disposal_processes ORDER BY created_at DESC`);
      return res.rows;
    });
  }

  // Step 1: Initiation by GESTOR_BENS_MOVEIS (Art. 78)
  @Post('disposals')
  @Roles('GESTOR_BENS_MOVEIS', 'ORGAO_CENTRAL_SISLOG')
  async initiateDisposal(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(initiateDisposalSchema, body);
    if (dto.destination === 'PERMUTA') {
      try {
        assertPublicExchangeOnly(Boolean(dto.recipientIsPublicEntity));
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }
    }

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const assetRes = await client.query<{
        id: string;
        is_cultural_asset: boolean;
        patrimonial_number: string | null;
      }>(`SELECT id, is_cultural_asset, patrimonial_number FROM assets WHERE id = $1`, [dto.assetId]);
      const asset = assetRes.rows[0];
      if (!asset) throw new NotFoundException('Bem patrimonial não encontrado.');

      const needsGov = requiresGovernorApproval({
        destination: dto.destination,
        isCulturalAsset: asset.is_cultural_asset,
      });

      const id = generateUuidV7();
      const seiProc = dto.seiProcessNumber
        ? { seiProcessNumber: dto.seiProcessNumber }
        : await this.sei.createProcess(`Desfazimento ${asset.patrimonial_number}`, '120100');

      await client.query(
        `INSERT INTO disposal_processes (
          id, orgao_id, ug_id, ua_id, subunidade_id, asset_id, destination,
          is_emergency_art87, requires_governor, recipient_is_public_entity,
          status, initiated_by_user_id, sei_process_number
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'INSTAURADO',$11,$12)`,
        [
          id,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          auth.tenantContext.uaId ?? null,
          auth.tenantContext.subunidadeId ?? null,
          dto.assetId,
          dto.destination,
          dto.isEmergencyArt87,
          needsGov,
          dto.recipientIsPublicEntity ?? null,
          auth.userId,
          seiProc.seiProcessNumber,
        ],
      );

      await client.query(
        `UPDATE assets SET status = 'EM_DESFAZIMENTO_VISTORIA' WHERE id = $1`,
        [dto.assetId],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'DISPOSAL_INITIATED',
        entityType: 'disposal_processes',
        entityId: id,
        afterJson: { ...dto, requiresGovernor: needsGov },
        seiReference: seiProc.seiProcessNumber,
      });

      return { id, status: 'INSTAURADO', requiresGovernor: needsGov, seiProcessNumber: seiProc.seiProcessNumber };
    });
  }

  // Step 2: Commission Laudo applying 50% rule (Arts. 21, 79, 80)
  @Post('disposals/:id/laudo')
  @Roles('MEMBRO_COMISSAO', 'GESTOR_BENS_MOVEIS', 'ORGAO_CENTRAL_SISLOG')
  async laudDisposal(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(laudDisposalSchema, body);
    const subtype = classifyInservibleBy50PercentRule({
      estimatedMarketValue: Money.fromDecimal(dto.estimatedMarketValue),
      recoveryQuote: Money.fromDecimal(dto.recoveryQuote),
    });

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const dRes = await client.query<{
        id: string;
        asset_id: string;
        initiated_by_user_id: string;
        requires_governor: boolean;
      }>(`SELECT * FROM disposal_processes WHERE id = $1`, [id]);
      const d = dRes.rows[0];
      if (!d) throw new NotFoundException('Processo de desfazimento não encontrado.');

      const memberRes = await client.query<{ user_id: string }>(
        `SELECT user_id FROM commission_members WHERE commission_id = $1`,
        [dto.commissionId],
      );
      if (memberRes.rows.length < 3) {
        throw new BadRequestException({
          code: 'COMMISSION_INVALID',
          message: 'Comissão de vistoria precisa ter no mínimo 3 membros (Art. 79).',
        });
      }
      if (memberRes.rows.some((m) => m.user_id === d.initiated_by_user_id)) {
        throw new BadRequestException({
          code: 'SOD_DISPOSAL_COMMISSION_CONFLICT',
          message: 'Quem instaurou o desfazimento não pode compor a Comissão de Vistoria (Arts. 78-86).',
        });
      }

      const nextStatus = d.requires_governor ? 'AGUARDANDO_AUTORIZACAO_GOVERNADOR' : 'LAUDADO';

      await client.query(
        `UPDATE disposal_processes
         SET commission_id = $2,
             estimated_market_value = $3,
             recovery_quote = $4,
             inservible_subtype = $5,
             asjur_opinion_doc_id = $6,
             election_legal_opinion_doc_id = $7,
             status = $8,
             lauded_at = now()
         WHERE id = $1`,
        [
          id,
          dto.commissionId,
          dto.estimatedMarketValue,
          dto.recoveryQuote,
          subtype,
          dto.asjurOpinionDocId ?? null,
          dto.electionLegalOpinionDocId ?? null,
          nextStatus,
        ],
      );

      await client.query(
        `UPDATE assets SET functional_condition = 'INSERVIVEL', inservible_subtype = $2 WHERE id = $1`,
        [d.asset_id, subtype],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'DISPOSAL_LAUDED',
        entityType: 'disposal_processes',
        entityId: id,
        afterJson: { inservibleSubtype: subtype, nextStatus, commissionId: dto.commissionId },
      });

      return { id, inservibleSubtype: subtype, status: nextStatus };
    });
  }

  // Step 3: Authorization by TITULAR_UG or exclusively GOVERNADOR (Arts. 73 §2º, 81, 87)
  @Post('disposals/:id/authorize')
  @Roles('TITULAR_UG', 'GOVERNADOR')
  @RequireStepUp()
  async authorizeDisposal(
    @Param('id') id: string,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const dRes = await client.query<{
        id: string;
        asset_id: string;
        initiated_by_user_id: string;
        commission_id: string | null;
        requires_governor: boolean;
        is_emergency_art87: boolean;
      }>(`SELECT * FROM disposal_processes WHERE id = $1`, [id]);
      const d = dRes.rows[0];
      if (!d) throw new NotFoundException('Processo de desfazimento não encontrado.');

      try {
        assertAuthorizationAuthority({
          actorRole: auth.activeRole,
          requiresGovernor: d.requires_governor,
        });
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }

      if (d.initiated_by_user_id === auth.userId) {
        throw new BadRequestException({
          code: 'SOD_DISPOSAL_DUPLICATE_SIGNER',
          message: 'Quem instaurou o desfazimento não pode autorizá-lo.',
        });
      }

      const nextStatus = d.is_emergency_art87 ? 'BAIXADO_EMERGENCIAL_RISCO' : 'AUTORIZADO';
      await client.query(
        `UPDATE disposal_processes
         SET status = $2, authorized_by_user_id = $3, authorized_by_role = $4, authorized_at = now()
         WHERE id = $1`,
        [id, nextStatus, auth.userId, auth.activeRole],
      );

      if (d.is_emergency_art87) {
        await client.query(`UPDATE assets SET status = 'BAIXADO_EMERGENCIAL_RISCO' WHERE id = $1`, [
          d.asset_id,
        ]);
      }

      await appendAuditLog(client, auth.tenantContext, {
        action: d.is_emergency_art87 ? 'EMERGENCY_WRITEOFF_ART87' : 'DISPOSAL_AUTHORIZED',
        entityType: 'disposal_processes',
        entityId: id,
        afterJson: { status: nextStatus, authorizedByRole: auth.activeRole },
      });

      return { id, status: nextStatus };
    });
  }

  // Step 4a: Accounting Write-off to Transitory Account (stops depreciation + starts 12-month timer — Art. 83)
  @Post('disposals/:id/transitory-writeoff')
  @Roles('CONTABILIDADE_SETORIAL')
  @RequireStepUp()
  async recordTransitoryWriteoff(
    @Param('id') id: string,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const dRes = await client.query<{
        id: string;
        asset_id: string;
        initiated_by_user_id: string;
        authorized_by_user_id: string | null;
        commission_id: string | null;
        status: string;
      }>(`SELECT * FROM disposal_processes WHERE id = $1`, [id]);
      const d = dRes.rows[0];
      if (!d) throw new NotFoundException('Processo de desfazimento não encontrado.');
      if (d.status !== 'AUTORIZADO') {
        throw new BadRequestException('Baixa de Vida Útil exige autorização prévia.');
      }

      const memberRes = d.commission_id
        ? await client.query<{ user_id: string }>(
            `SELECT user_id FROM commission_members WHERE commission_id = $1`,
            [d.commission_id],
          )
        : { rows: [] };

      try {
        assertFourDistinctDisposalSignatures({
          initiatedByUserId: d.initiated_by_user_id,
          commissionMemberIds: memberRes.rows.map((m) => m.user_id),
          authorizedByUserId: d.authorized_by_user_id ?? '',
          accountedByUserId: auth.userId,
        });
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }

      const assetRes = await client.query<{ net_book_value: string }>(
        `SELECT net_book_value FROM assets WHERE id = $1`,
        [d.asset_id],
      );
      const reversalDue = CalendarDeadlineService.addCalendarMonths(
        new Date(),
        STATUTORY_SLAS.TRANSITORY_ACCOUNT_MAX_MONTHS,
      )
        .toISOString()
        .slice(0, 10);

      const batch = await this.siafe.exportEventBatch({
        eventType: 'CONTABIL_BAIXA_VIDA_UTIL',
        ugId: auth.tenantContext.ugId!,
        totalAmount: assetRes.rows[0]?.net_book_value ?? '0.00',
        referencePeriod: new Date().toISOString().slice(0, 7),
        payload: { disposalId: id, assetId: d.asset_id },
      });

      await client.query(
        `UPDATE disposal_processes
         SET status = 'BAIXA_VIDA_UTIL_CONTA_TRANSITORIA',
             transitory_account_by_user_id = $2,
             transitory_account_at = now(),
             transitory_reversal_due_date = $3
         WHERE id = $1`,
        [id, auth.userId, reversalDue],
      );
      await client.query(
        `UPDATE assets SET status = 'BAIXA_VIDA_UTIL_CONTA_TRANSITORIA' WHERE id = $1`,
        [d.asset_id],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'CONTABIL_BAIXA_VIDA_UTIL',
        entityType: 'disposal_processes',
        entityId: id,
        afterJson: { reversalDue, siafeBatchId: batch.batchId },
      });

      return { id, status: 'BAIXA_VIDA_UTIL_CONTA_TRANSITORIA', reversalDue, siafeBatchId: batch.batchId };
    });
  }

  // Publish to Sislog Statewide Showcase (30 calendar days minimum — Art. 84)
  @Post('disposals/:id/publish-showcase')
  @Roles('GESTOR_BENS_MOVEIS', 'ORGAO_CENTRAL_SISLOG')
  async publishToShowcase(
    @Param('id') id: string,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const dRes = await client.query<{
        id: string;
        asset_id: string;
        inservible_subtype: InservibleSubtype | null;
      }>(`SELECT * FROM disposal_processes WHERE id = $1`, [id]);
      const d = dRes.rows[0];
      if (!d) throw new NotFoundException('Processo de desfazimento não encontrado.');

      const aRes = await client.query<{
        patrimonial_number: string;
        description: string;
        conservation_state: string;
      }>(`SELECT patrimonial_number, description, conservation_state FROM assets WHERE id = $1`, [
        d.asset_id,
      ]);
      const a = aRes.rows[0]!;
      const minReleaseDate = CalendarDeadlineService.addCalendarDays(
        new Date(),
        STATUTORY_SLAS.SISLOG_SHOWCASE_MIN_DAYS,
      )
        .toISOString()
        .slice(0, 10);

      const listingId = generateUuidV7();
      await client.query(
        `INSERT INTO sislog_showcase_listings (
          id, disposal_process_id, orgao_id, ug_id, asset_id, patrimonial_number,
          public_description, conservation_state, inservible_subtype, min_release_date
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          listingId,
          id,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          d.asset_id,
          a.patrimonial_number,
          a.description,
          a.conservation_state,
          d.inservible_subtype ?? 'DESUSO_OCIOSO',
          minReleaseDate,
        ],
      );

      await client.query(
        `UPDATE disposal_processes SET status = 'PUBLICADO_VITRINE_SISLOG', showcase_published_at = now() WHERE id = $1`,
        [id],
      );
      await client.query(`UPDATE assets SET status = 'PUBLICADO_VITRINE_SISLOG' WHERE id = $1`, [
        d.asset_id,
      ]);

      await appendAuditLog(client, auth.tenantContext, {
        action: 'SHOWCASE_PUBLISHED',
        entityType: 'sislog_showcase_listings',
        entityId: listingId,
        afterJson: { disposalId: id, minReleaseDate },
      });

      return { listingId, disposalId: id, minReleaseDate, status: 'PUBLICADO_VITRINE_SISLOG' };
    });
  }

  // Cross-tenant controlled view of Sislog Showcase (Data Minimization — Art. 84)
  @Get('showcase')
  async listShowcase(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(`SELECT * FROM v_sislog_showcase ORDER BY published_at DESC`);
      return res.rows;
    });
  }

  @Post('showcase/:listingId/interest')
  @Roles('GESTOR_BENS_MOVEIS', 'TITULAR_UG', 'ORGAO_CENTRAL_SISLOG')
  async expressInterest(
    @Param('listingId') listingId: string,
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(expressShowcaseInterestSchema, body);
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      await client.query(
        `UPDATE sislog_showcase_listings
         SET status = 'INTERESSE_MANIFESTADO',
             interested_orgao_id = $2,
             interested_ug_id = $3,
             interested_user_id = $4,
             interest_notes = $5,
             interest_expressed_at = now()
         WHERE id = $1`,
        [listingId, auth.tenantContext.orgaoId, auth.tenantContext.ugId, auth.userId, dto.notes],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'SHOWCASE_INTEREST_EXPRESSED',
        entityType: 'sislog_showcase_listings',
        entityId: listingId,
        afterJson: { interestedUgId: auth.tenantContext.ugId, notes: dto.notes },
      });
      return { listingId, status: 'INTERESSE_MANIFESTADO' };
    });
  }

  // Step 4b: Definitive Write-off by CONTABILIDADE_SETORIAL (Art. 86) with 30d Showcase + Election Year + CNORP checks
  @Post('disposals/:id/definitive-writeoff')
  @Roles('CONTABILIDADE_SETORIAL')
  @RequireStepUp()
  async definitiveWriteoff(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(definitiveWriteoffSchema, body);
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const dRes = await client.query<{
        id: string;
        asset_id: string;
        destination: DisposalDestination;
        inservible_subtype: InservibleSubtype | null;
        showcase_published_at: Date | null;
        election_legal_opinion_doc_id: string | null;
        sei_process_number: string | null;
      }>(`SELECT * FROM disposal_processes WHERE id = $1`, [id]);
      const d = dRes.rows[0];
      if (!d) throw new NotFoundException('Processo de desfazimento não encontrado.');

      const aRes = await client.query<{
        patrimonial_number: string;
        is_hazardous_waste: boolean;
        requires_inutilization_term: boolean;
        net_book_value: string;
      }>(
        `SELECT patrimonial_number, is_hazardous_waste, requires_inutilization_term, net_book_value FROM assets WHERE id = $1`,
        [d.asset_id],
      );
      const a = aRes.rows[0]!;

      const electionParam = await client.query<{ param_value: { electionYears: number[] } }>(
        `SELECT param_value FROM sislog_parameters WHERE param_key = 'ELECTION_CALENDAR'`,
      );
      const electionYears = electionParam.rows[0]?.param_value.electionYears ?? [];

      try {
        assertElectionYearDonationAllowed({
          destination: d.destination,
          referenceYear: dto.referenceYear,
          electionYears,
          electionLegalOpinionDocId: d.election_legal_opinion_doc_id,
        });

        assertShowcaseMinimumDuration({
          inservibleSubtype: d.inservible_subtype,
          destination: d.destination,
          publishedAt: d.showcase_published_at ? new Date(d.showcase_published_at) : null,
        });

        if (d.destination === 'DESCARTE_SUCATA' || d.destination === 'INUTILIZACAO') {
          assertDiscardChecklist({
            usefulPartsRemoved: dto.usefulPartsRemoved,
            patrimonialTagRemoved: dto.patrimonialTagRemoved,
            isHazardousWaste: a.is_hazardous_waste,
            cnorpNumber: dto.cnorpNumber ?? null,
            requiresInutilizationTerm: a.requires_inutilization_term || d.destination === 'INUTILIZACAO',
            inutilizationTermSigned: dto.inutilizationTermSigned,
          });
        }
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }

      let pdfMeta: { sha256Hash: string; verificationCode: string } | null = null;
      if (d.destination === 'DESCARTE_SUCATA' || d.destination === 'INUTILIZACAO') {
        const pdf = await generateTermoInutilizacaoPdf({
          ugName: 'Unidade Gestora ERJ',
          assetNumber: a.patrimonial_number,
          reason: d.destination,
          cnorpNumber: dto.cnorpNumber ?? null,
          seiProcessNumber: d.sei_process_number,
        });
        pdfMeta = { sha256Hash: pdf.sha256Hash, verificationCode: pdf.verificationCode };
      }

      const batch = await this.siafe.exportEventBatch({
        eventType: 'CONTABIL_BAIXA_DEFINITIVA',
        ugId: auth.tenantContext.ugId!,
        totalAmount: a.net_book_value,
        referencePeriod: new Date().toISOString().slice(0, 7),
        payload: { disposalId: id, assetId: d.asset_id },
      });

      await client.query(
        `UPDATE disposal_processes
         SET status = 'BAIXADO_DEFINITIVO',
             useful_parts_removed = $2,
             patrimonial_tag_removed = $3,
             cnorp_number = $4,
             inutilization_term_signed = $5,
             definitive_writeoff_by_user_id = $6,
             definitive_writeoff_at = now(),
             pdf_sha256_hash = COALESCE($7, pdf_sha256_hash),
             verification_code = COALESCE($8, verification_code)
         WHERE id = $1`,
        [
          id,
          dto.usefulPartsRemoved,
          dto.patrimonialTagRemoved,
          dto.cnorpNumber ?? null,
          dto.inutilizationTermSigned,
          auth.userId,
          pdfMeta?.sha256Hash ?? null,
          pdfMeta?.verificationCode ?? null,
        ],
      );
      await client.query(`UPDATE assets SET status = 'BAIXADO_DEFINITIVO' WHERE id = $1`, [d.asset_id]);

      await appendAuditLog(client, auth.tenantContext, {
        action: 'CONTABIL_BAIXA_DEFINITIVA',
        entityType: 'disposal_processes',
        entityId: id,
        afterJson: { status: 'BAIXADO_DEFINITIVO', siafeBatchId: batch.batchId, ...pdfMeta },
      });

      return { id, status: 'BAIXADO_DEFINITIVO', siafeBatchId: batch.batchId, ...pdfMeta };
    });
  }

  // Worker endpoint: Automatic 12-month transitory account reversal (Art. 83 §§1º-2º)
  @Post('disposals/run-12m-reversal')
  @Roles('ORGAO_CENTRAL_SISLOG', 'CONTABILIDADE_SETORIAL', 'GESTOR_BENS_MOVEIS')
  async runTwelveMonthReversal(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query<{
        id: string;
        asset_id: string;
        transitory_account_at: Date;
      }>(
        `SELECT id, asset_id, transitory_account_at FROM disposal_processes
         WHERE status IN ('BAIXA_VIDA_UTIL_CONTA_TRANSITORIA','PUBLICADO_VITRINE_SISLOG')
           AND transitory_account_at IS NOT NULL`,
      );
      let reversedCount = 0;
      for (const row of res.rows) {
        if (isTransitoryAccountExpired(new Date(row.transitory_account_at))) {
          await client.query(
            `UPDATE disposal_processes SET status = 'INTERROMPIDO_REAVALIACAO' WHERE id = $1`,
            [row.id],
          );
          await client.query(
            `UPDATE assets SET status = 'REAVALIACAO_OBRIGATORIA' WHERE id = $1`,
            [row.asset_id],
          );
          await appendAuditLog(client, auth.tenantContext, {
            action: 'DISPOSAL_REVERSED_12M_ART83',
            entityType: 'disposal_processes',
            entityId: row.id,
            afterJson: { assetStatus: 'REAVALIACAO_OBRIGATORIA' },
          });
          reversedCount++;
        }
      }
      return { reversedCount };
    });
  }
}
