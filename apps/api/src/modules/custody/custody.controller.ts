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
  createCautelaSchema,
  createMovementSchema,
  createResponsibilityTransferSchema,
} from '@sigbm/contracts';
import { appendAuditLog } from '@sigbm/database';
import {
  CalendarDeadlineService,
  STATUTORY_SLAS,
  SodViolationError,
  assertAssetTransition,
  assertDualCustody,
  assertResponsibilityTransferSod,
  generateUuidV7,
  resolveCautelaResponsible,
  type AssetStatus,
  type EmploymentType,
} from '@sigbm/domain';
import {
  generateCertidaoNadaConstaPdf,
  generateGuiaMovimentacaoPdf,
  generateTermoCautelaPdf,
} from '@sigbm/pdf-templates';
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

@ApiTags('Custody, Movements & Transfers')
@ApiBearerAuth()
@UseGuards(RbacPolicyGuard)
@Controller()
export class CustodyController {
  constructor(
    private readonly db: DatabaseService,
    @Inject(SEI_RJ_PORT) private readonly sei: SeiRjPort,
  ) {}

  @Get('movements')
  async listMovements(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(`SELECT * FROM movements ORDER BY created_at DESC`);
      return res.rows;
    });
  }

  @Post('movements')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'AGENTE_BENS_MOVEIS', 'ENCARREGADO_BENS_MOVEIS', 'TITULAR_UG')
  async createMovement(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(createMovementSchema, body);
    try {
      assertDualCustody(auth.userId, dto.receiverUserId);
    } catch (err) {
      if (err instanceof SodViolationError) {
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      throw err;
    }

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const assetRes = await client.query<{
        id: string;
        status: AssetStatus;
        patrimonial_number: string | null;
        is_identified: boolean;
        current_unit_id: string;
        description: string;
      }>(
        `SELECT id, status, patrimonial_number, is_identified, current_unit_id, description FROM assets WHERE id = $1`,
        [dto.assetId],
      );
      const asset = assetRes.rows[0];
      if (!asset) throw new NotFoundException('Bem patrimonial não encontrado.');

      const targetStatus: AssetStatus =
        dto.movementType === 'DISTRIBUICAO_INICIAL' ? 'EM_USO' : 'EM_TRANSITO_INTERNO';
      try {
        assertAssetTransition(asset.status, targetStatus, {
          patrimonialNumber: asset.patrimonial_number,
          isIdentified: asset.is_identified,
        });
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }

      const id = generateUuidV7();
      const awarenessRequired = dto.movementType === 'REMANEJAMENTO' && asset.current_unit_id !== dto.toUnitId;
      const awarenessDue = awarenessRequired
        ? CalendarDeadlineService.addCalendarDays(new Date(), STATUTORY_SLAS.RELOCATION_GESTOR_AWARENESS_DAYS)
            .toISOString()
            .slice(0, 10)
        : null;

      const receiverRes = await client.query<{ full_name: string }>(
        `SELECT full_name FROM users WHERE id = $1`,
        [dto.receiverUserId],
      );
      const receiverName = receiverRes.rows[0]?.full_name ?? dto.receiverUserId;

      const seiProc = await this.sei.createProcess(
        `Guia de Movimentação ${asset.patrimonial_number}`,
        '120100',
      );
      const pdf = await generateGuiaMovimentacaoPdf({
        ugName: 'Unidade Gestora ERJ',
        movementType: dto.movementType,
        assetNumber: asset.patrimonial_number ?? 'N/A',
        fromUnit: asset.current_unit_id,
        toUnit: dto.toUnitId,
        senderName: auth.fullName,
        receiverName,
        seiProcessNumber: seiProc.seiProcessNumber,
      });
      await this.sei.attachDocument(
        seiProc.seiProcessNumber,
        'Guia de Movimentação',
        pdf.bytes,
        pdf.sha256Hash,
      );

      await client.query(
        `INSERT INTO movements (
          id, orgao_id, ug_id, ua_id, subunidade_id, asset_id, movement_type,
          from_unit_id, to_unit_id, sender_user_id, receiver_user_id, status,
          gestor_awareness_required, gestor_awareness_due_date, sei_process_number,
          pdf_sha256_hash, verification_code
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'PENDENTE_ACEITE',$12,$13,$14,$15,$16)`,
        [
          id,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          auth.tenantContext.uaId ?? null,
          auth.tenantContext.subunidadeId ?? null,
          dto.assetId,
          dto.movementType,
          asset.current_unit_id,
          dto.toUnitId,
          auth.userId,
          dto.receiverUserId,
          awarenessRequired,
          awarenessDue,
          seiProc.seiProcessNumber,
          pdf.sha256Hash,
          pdf.verificationCode,
        ],
      );

      if (dto.movementType === 'REMANEJAMENTO') {
        await client.query(`UPDATE assets SET status = 'EM_TRANSITO_INTERNO' WHERE id = $1`, [
          dto.assetId,
        ]);
      }

      await appendAuditLog(client, auth.tenantContext, {
        action: 'MOVEMENT_CREATED',
        entityType: 'movements',
        entityId: id,
        afterJson: {
          ...dto,
          status: 'PENDENTE_ACEITE',
          seiProcessNumber: seiProc.seiProcessNumber,
          pdfSha256Hash: pdf.sha256Hash,
          verificationCode: pdf.verificationCode,
        },
        seiReference: seiProc.seiProcessNumber,
      });

      return {
        id,
        status: 'PENDENTE_ACEITE',
        gestorAwarenessRequired: awarenessRequired,
        gestorAwarenessDueDate: awarenessDue,
        seiProcessNumber: seiProc.seiProcessNumber,
        pdfSha256Hash: pdf.sha256Hash,
        verificationCode: pdf.verificationCode,
      };
    });
  }

  @Post('movements/:id/accept')
  async acceptMovement(
    @Param('id') id: string,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const mRes = await client.query<{
        id: string;
        asset_id: string;
        to_unit_id: string;
        sender_user_id: string;
        receiver_user_id: string;
        status: string;
      }>(`SELECT * FROM movements WHERE id = $1`, [id]);
      const m = mRes.rows[0];
      if (!m) throw new NotFoundException('Guia de movimentação não encontrada.');
      if (m.status !== 'PENDENTE_ACEITE') {
        throw new BadRequestException('Movimentação já finalizada.');
      }

      try {
        assertDualCustody(m.sender_user_id, auth.userId);
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }

      await client.query(
        `UPDATE movements SET status = 'ACEITO', accepted_at = now() WHERE id = $1`,
        [id],
      );
      await client.query(
        `UPDATE assets
         SET status = 'EM_USO',
             functional_condition = 'EM_USO',
             current_unit_id = $2,
             available_for_use_at = COALESCE(available_for_use_at, current_date)
         WHERE id = $1`,
        [m.asset_id, m.to_unit_id],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'MOVEMENT_ACCEPTED',
        entityType: 'movements',
        entityId: id,
        afterJson: { status: 'ACEITO', acceptedBy: auth.userId },
      });

      return { id, status: 'ACEITO', assetStatus: 'EM_USO' };
    });
  }

  @Post('movements/:id/acknowledge')
  @Roles('GESTOR_BENS_MOVEIS', 'TITULAR_UG')
  async acknowledgeMovement(
    @Param('id') id: string,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      await client.query(`UPDATE movements SET gestor_aware_at = now() WHERE id = $1`, [id]);
      await appendAuditLog(client, auth.tenantContext, {
        action: 'MOVEMENT_GESTOR_ACKNOWLEDGED',
        entityType: 'movements',
        entityId: id,
      });
      return { id, acknowledged: true };
    });
  }

  @Get('cautelas')
  async listCautelas(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(`SELECT * FROM cautelas ORDER BY created_at DESC`);
      return res.rows;
    });
  }

  @Post('cautelas')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'AGENTE_BENS_MOVEIS', 'ENCARREGADO_BENS_MOVEIS', 'TITULAR_UG')
  @RequireStepUp()
  async createCautela(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(createCautelaSchema, body);
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const targetUserRes = await client.query<{
        id: string;
        full_name: string;
        employment_type: EmploymentType;
        immediate_supervisor_id: string | null;
      }>(
        `SELECT id, full_name, employment_type, immediate_supervisor_id FROM users WHERE id = $1`,
        [dto.targetUserId],
      );
      const targetUser = targetUserRes.rows[0];
      if (!targetUser) throw new NotFoundException('Usuário destinatário não encontrado.');

      const assetRes = await client.query<{
        id: string;
        patrimonial_number: string | null;
        is_identified: boolean;
        description: string;
        status: AssetStatus;
      }>(`SELECT id, patrimonial_number, is_identified, description, status FROM assets WHERE id = $1`, [
        dto.assetId,
      ]);
      const asset = assetRes.rows[0];
      if (!asset) throw new NotFoundException('Bem patrimonial não encontrado.');
      if (!asset.patrimonial_number || !asset.is_identified) {
        throw new BadRequestException({
          code: 'ASSET_NOT_IDENTIFIED_ART48',
          message: 'Bem precisa estar tombado e identificado antes de cautela (Art. 48 §3º).',
        });
      }

      if (dto.gestorApprovedException && !auth.roles.includes('GESTOR_BENS_MOVEIS')) {
        throw new BadRequestException({
          code: 'CAUTELA_EXCEPTION_REQUIRES_GESTOR_ROLE',
          message: 'Apenas GESTOR_BENS_MOVEIS pode aprovar exceção de força maior (Art. 15).',
        });
      }

      let resolution;
      try {
        resolution = resolveCautelaResponsible({
          targetUserId: targetUser.id,
          targetEmploymentType: targetUser.employment_type,
          immediateSupervisorId: targetUser.immediate_supervisor_id,
          forceMajeureJustification: dto.forceMajeureJustification ?? null,
          gestorApprovedException: dto.gestorApprovedException,
        });
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }

      const respRes = await client.query<{ full_name: string }>(
        `SELECT full_name FROM users WHERE id = $1`,
        [resolution.responsibleUserId],
      );
      const responsibleName = respRes.rows[0]?.full_name ?? resolution.responsibleUserId;

      const id = generateUuidV7();
      const seiProc = await this.sei.createProcess(
        `Termo de Cautela ${asset.patrimonial_number}`,
        '120100',
      );
      const pdf = await generateTermoCautelaPdf({
        ugName: 'Unidade Gestora ERJ',
        assetNumber: asset.patrimonial_number,
        assetDescription: asset.description,
        responsibleName,
        requestedForName: targetUser.full_name,
        redirectedToSupervisor: resolution.redirectedToSupervisor,
        seiProcessNumber: seiProc.seiProcessNumber,
      });
      await this.sei.attachDocument(
        seiProc.seiProcessNumber,
        'Termo de Cautela',
        pdf.bytes,
        pdf.sha256Hash,
      );

      await client.query(
        `INSERT INTO cautelas (
          id, orgao_id, ug_id, ua_id, subunidade_id, asset_id, requested_for_user_id,
          responsible_user_id, redirected_to_supervisor, exception_applied,
          force_majeure_justification, exception_approved_by, exclusive_use_justification,
          status, sei_process_number, pdf_sha256_hash, verification_code
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'ATIVA',$14,$15,$16)`,
        [
          id,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          auth.tenantContext.uaId ?? null,
          auth.tenantContext.subunidadeId ?? null,
          dto.assetId,
          dto.targetUserId,
          resolution.responsibleUserId,
          resolution.redirectedToSupervisor,
          resolution.exceptionApplied,
          dto.forceMajeureJustification ?? null,
          resolution.exceptionApplied ? auth.userId : null,
          dto.exclusiveUseJustification ?? null,
          seiProc.seiProcessNumber,
          pdf.sha256Hash,
          pdf.verificationCode,
        ],
      );

      if (asset.status === 'EM_USO') {
        await client.query(`UPDATE assets SET status = 'EM_USO_CAUTELADO' WHERE id = $1`, [
          dto.assetId,
        ]);
      }

      await appendAuditLog(client, auth.tenantContext, {
        action: 'CAUTELA_ISSUED',
        entityType: 'cautelas',
        entityId: id,
        afterJson: {
          ...resolution,
          seiProcessNumber: seiProc.seiProcessNumber,
          pdfSha256Hash: pdf.sha256Hash,
          verificationCode: pdf.verificationCode,
        },
        seiReference: seiProc.seiProcessNumber,
      });

      return {
        id,
        ...resolution,
        seiProcessNumber: seiProc.seiProcessNumber,
        pdfSha256Hash: pdf.sha256Hash,
        verificationCode: pdf.verificationCode,
      };
    });
  }

  @Post('cautelas/:id/return')
  @Roles('ORGAO_CENTRAL_SISLOG', 'GESTOR_BENS_MOVEIS', 'AGENTE_BENS_MOVEIS', 'TITULAR_UG')
  async returnCautela(
    @Param('id') id: string,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query<{ asset_id: string }>(
        `UPDATE cautelas SET status = 'BAIXADA', returned_at = now() WHERE id = $1 AND status = 'ATIVA' RETURNING asset_id`,
        [id],
      );
      if (!res.rows[0]) throw new NotFoundException('Termo de Cautela ativo não encontrado.');
      await client.query(`UPDATE assets SET status = 'EM_USO' WHERE id = $1`, [res.rows[0].asset_id]);
      await appendAuditLog(client, auth.tenantContext, {
        action: 'CAUTELA_RETURNED',
        entityType: 'cautelas',
        entityId: id,
      });
      return { id, status: 'BAIXADA' };
    });
  }

  @Get('responsibility-transfers')
  async listTransfers(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(`SELECT * FROM responsibility_transfers ORDER BY created_at DESC`);
      return res.rows;
    });
  }

  @Post('responsibility-transfers')
  @Roles('ORGAO_CENTRAL_SISLOG', 'TITULAR_UG', 'GESTOR_BENS_MOVEIS', 'RECURSOS_HUMANOS')
  async createTransfer(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(createResponsibilityTransferSchema, body);
    if (dto.outgoingUserId === dto.incomingUserId) {
      throw new BadRequestException({
        code: 'SOD_TRANSFER_SAME_USER',
        message: 'Cedente e sucessor devem ser servidores distintos (Arts. 10-12).',
      });
    }
    const id = generateUuidV7();
    const dueDate = CalendarDeadlineService.addCalendarDays(
      new Date(),
      STATUTORY_SLAS.AGENT_OFFBOARDING_DAYS,
    )
      .toISOString()
      .slice(0, 10);

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const seiProc = await this.sei.createProcess(
        `Transferência de Responsabilidade (${dto.outgoingRole})`,
        '120100',
      );
      await client.query(
        `INSERT INTO responsibility_transfers (
          id, orgao_id, ug_id, ua_id, subunidade_id, unit_id, outgoing_user_id, incoming_user_id,
          outgoing_role, is_substitute_handover, transfer_inventory_id, reason, due_date,
          status, outgoing_signed_at, incoming_signed_at, sei_process_number
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'PENDENTE_ASSINATURA',now(),now(),$14)`,
        [
          id,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          auth.tenantContext.uaId ?? null,
          auth.tenantContext.subunidadeId ?? null,
          dto.unitId,
          dto.outgoingUserId,
          dto.incomingUserId,
          dto.outgoingRole,
          dto.isSubstituteHandover,
          dto.transferInventoryId ?? null,
          dto.reason,
          dueDate,
          seiProc.seiProcessNumber,
        ],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'RESPONSIBILITY_TRANSFER_OPENED',
        entityType: 'responsibility_transfers',
        entityId: id,
        afterJson: { ...dto, dueDate, seiProcessNumber: seiProc.seiProcessNumber },
        seiReference: seiProc.seiProcessNumber,
      });

      return { id, status: 'PENDENTE_ASSINATURA', dueDate, seiProcessNumber: seiProc.seiProcessNumber };
    });
  }

  @Post('responsibility-transfers/:id/clearance')
  @Roles('GESTOR_BENS_MOVEIS', 'TITULAR_UG')
  @RequireStepUp()
  async issueClearanceCertificate(
    @Param('id') id: string,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const tRes = await client.query<{
        id: string;
        outgoing_user_id: string;
        incoming_user_id: string;
        outgoing_role: 'GESTOR_BENS_MOVEIS' | 'AGENTE_BENS_MOVEIS' | 'ENCARREGADO_BENS_MOVEIS';
        transfer_inventory_id: string | null;
        sei_process_number: string | null;
      }>(`SELECT * FROM responsibility_transfers WHERE id = $1`, [id]);
      const t = tRes.rows[0];
      if (!t) throw new NotFoundException('Transferência de responsabilidade não encontrada.');

      try {
        assertResponsibilityTransferSod({
          outgoingUserId: t.outgoing_user_id,
          incomingUserId: t.incoming_user_id,
          validatorUserId: auth.userId,
          outgoingRole: t.outgoing_role,
          transferInventoryId: t.transfer_inventory_id,
        });
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }

      const userRes = await client.query<{ full_name: string; registration_number: string }>(
        `SELECT full_name, registration_number FROM users WHERE id = $1`,
        [t.outgoing_user_id],
      );
      const u = userRes.rows[0];
      const pdf = await generateCertidaoNadaConstaPdf({
        ugName: 'Unidade Gestora ERJ',
        userName: u?.full_name ?? t.outgoing_user_id,
        registrationNumber: u?.registration_number ?? 'N/A',
        transferId: t.id,
        issuedByName: auth.fullName,
        seiProcessNumber: t.sei_process_number,
      });

      if (t.sei_process_number) {
        await this.sei.attachDocument(
          t.sei_process_number,
          'Certidão de Nada Consta Patrimonial',
          pdf.bytes,
          pdf.sha256Hash,
        );
        await this.sei.dispatchProcess(t.sei_process_number, 'RH', 'Certidão de Nada Consta emitida.');
      }

      const certId = generateUuidV7();
      await client.query(
        `INSERT INTO clearance_certificates (
          id, orgao_id, ug_id, ua_id, subunidade_id, transfer_id, user_id,
          issued_by_user_id, sent_to_hr_at, sei_process_number, pdf_sha256_hash, verification_code
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,$10,$11)`,
        [
          certId,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          auth.tenantContext.uaId ?? null,
          auth.tenantContext.subunidadeId ?? null,
          t.id,
          t.outgoing_user_id,
          auth.userId,
          t.sei_process_number,
          pdf.sha256Hash,
          pdf.verificationCode,
        ],
      );

      await client.query(
        `UPDATE responsibility_transfers
         SET status = 'CONCLUIDO', validator_user_id = $2, validated_at = now(),
             pdf_sha256_hash = $3, verification_code = $4
         WHERE id = $1`,
        [t.id, auth.userId, pdf.sha256Hash, pdf.verificationCode],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'CLEARANCE_CERTIFICATE_ISSUED',
        entityType: 'clearance_certificates',
        entityId: certId,
        afterJson: {
          transferId: t.id,
          userId: t.outgoing_user_id,
          pdfSha256Hash: pdf.sha256Hash,
          verificationCode: pdf.verificationCode,
        },
        seiReference: t.sei_process_number,
      });

      return {
        id: certId,
        transferId: t.id,
        pdfSha256Hash: pdf.sha256Hash,
        verificationCode: pdf.verificationCode,
        sentToHr: true,
      };
    });
  }
}
