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
import {
  createCessionSchema,
  createExternalTransferSchema,
  createPrivateAssetSchema,
  createUsagePermissionSchema,
  exitPrivateAssetSchema,
} from '@sigbm/contracts';
import { appendAuditLog } from '@sigbm/database';
import {
  AesGcmCrypto,
  CalendarDeadlineService,
  STATUTORY_SLAS,
  SodViolationError,
  assertCessionDurationWithinUsefulLife,
  assertPrivateAssetExitDualConsent,
  generateUuidV7,
  maskCpf,
} from '@sigbm/domain';
import {
  CurrentAuth,
  Roles,
  parseWithZod,
  type AuthenticatedRequest,
} from '../../common/auth-context.js';
import { DatabaseService } from '../../common/database.service.js';
import { RbacPolicyGuard } from '../../common/rbac-policy.guard.js';

@ApiTags('External Transfers, Cessions, Permissions & Private Assets')
@ApiBearerAuth()
@UseGuards(RbacPolicyGuard)
@Controller()
export class ExternalMovementsController {
  private readonly crypto: AesGcmCrypto;

  constructor(private readonly db: DatabaseService) {
    this.crypto = new AesGcmCrypto(
      process.env['LGPD_ENCRYPTION_KEY'] ??
        '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    );
  }

  @Post('external-transfers')
  @Roles('TITULAR_UG', 'GESTOR_BENS_MOVEIS', 'ORGAO_CENTRAL_SISLOG')
  async createExternalTransfer(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(createExternalTransferSchema, body);
    const id = generateUuidV7();
    const dueDate = CalendarDeadlineService.addCalendarDays(
      new Date(),
      STATUTORY_SLAS.EXTERNAL_TRANSFER_DAYS,
    )
      .toISOString()
      .slice(0, 10);

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      await client.query(
        `INSERT INTO external_transfers (
          id, orgao_id, ug_id, destination_orgao_id, destination_ug_id, asset_id,
          due_date, status, authorized_by_user_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,'INSTAURADA',$8)`,
        [
          id,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          dto.destinationOrgaoId,
          dto.destinationUgId,
          dto.assetId,
          dueDate,
          auth.userId,
        ],
      );
      await client.query(`UPDATE assets SET status = 'EM_TRANSFERENCIA_EXTERNA' WHERE id = $1`, [
        dto.assetId,
      ]);
      await appendAuditLog(client, auth.tenantContext, {
        action: 'EXTERNAL_TRANSFER_OPENED',
        entityType: 'external_transfers',
        entityId: id,
        afterJson: { ...dto, dueDate },
      });
      return { id, status: 'INSTAURADA', dueDate };
    });
  }

  @Post('cessions')
  @Roles('TITULAR_UG', 'GESTOR_BENS_MOVEIS', 'ORGAO_CENTRAL_SISLOG')
  async createCession(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(createCessionSchema, body);
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const aRes = await client.query<{ useful_life_months: number; is_art_work: boolean }>(
        `SELECT useful_life_months, is_art_work FROM assets WHERE id = $1`,
        [dto.assetId],
      );
      const a = aRes.rows[0];
      if (!a) throw new NotFoundException('Bem patrimonial não encontrado.');

      try {
        assertCessionDurationWithinUsefulLife({
          durationMonths: dto.durationMonths,
          remainingUsefulLifeMonths: a.useful_life_months,
          isArtWork: a.is_art_work,
        });
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }

      const id = generateUuidV7();
      const endDate = CalendarDeadlineService.addCalendarMonths(
        new Date(dto.startDate),
        dto.durationMonths,
      )
        .toISOString()
        .slice(0, 10);

      await client.query(
        `INSERT INTO cessions (
          id, orgao_id, ug_id, asset_id, grantee_name, duration_months,
          start_date, end_date, is_art_work_exception, status, authorized_by_user_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'ATIVA',$10)`,
        [
          id,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          dto.assetId,
          dto.granteeName,
          dto.durationMonths,
          dto.startDate,
          endDate,
          a.is_art_work,
          auth.userId,
        ],
      );
      await client.query(`UPDATE assets SET status = 'CEDIDO_TERCEIRO' WHERE id = $1`, [dto.assetId]);
      await appendAuditLog(client, auth.tenantContext, {
        action: 'CESSION_CREATED',
        entityType: 'cessions',
        entityId: id,
        afterJson: { ...dto, endDate, isArtWorkException: a.is_art_work },
      });
      return { id, endDate, isArtWorkException: a.is_art_work };
    });
  }

  @Post('usage-permissions')
  @Roles('TITULAR_UG', 'GESTOR_BENS_MOVEIS', 'ORGAO_CENTRAL_SISLOG')
  async requestUsagePermission(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(createUsagePermissionSchema, body);
    const id = generateUuidV7();
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      await client.query(
        `INSERT INTO usage_permissions (
          id, orgao_id, ug_id, asset_id, permittee_name, purpose,
          status, requested_by_user_id
        ) VALUES ($1,$2,$3,$4,$5,$6,'AGUARDANDO_AUTORIZACAO_GOVERNADOR',$7)`,
        [id, auth.tenantContext.orgaoId, auth.tenantContext.ugId, dto.assetId, dto.permitteeName, dto.purpose, auth.userId],
      );
      await appendAuditLog(client, auth.tenantContext, {
        action: 'USAGE_PERMISSION_ROUTED_TO_GOVERNOR',
        entityType: 'usage_permissions',
        entityId: id,
        afterJson: dto,
      });
      return { id, status: 'AGUARDANDO_AUTORIZACAO_GOVERNADOR' };
    });
  }

  @Post('usage-permissions/:id/approve')
  @Roles('GOVERNADOR')
  async approveUsagePermission(
    @Param('id') id: string,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query<{ asset_id: string }>(
        `UPDATE usage_permissions
         SET status = 'APROVADA', approved_by_governor_id = $2, approved_at = now()
         WHERE id = $1 RETURNING asset_id`,
        [id, auth.userId],
      );
      if (!res.rows[0]) throw new NotFoundException('Permissão de Uso não encontrada.');
      await client.query(`UPDATE assets SET status = 'PERMITIDO_USO_PRIVADO' WHERE id = $1`, [
        res.rows[0].asset_id,
      ]);
      await appendAuditLog(client, auth.tenantContext, {
        action: 'USAGE_PERMISSION_APPROVED_BY_GOVERNOR',
        entityType: 'usage_permissions',
        entityId: id,
      });
      return { id, status: 'APROVADA' };
    });
  }

  @Get('governor-queue')
  @Roles('GOVERNADOR', 'AUDITOR_CONTROLE', 'ORGAO_CENTRAL_SISLOG')
  async listGovernorQueue(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(`SELECT * FROM v_governor_queue ORDER BY created_at DESC`);
      return res.rows;
    });
  }

  @Get('private-assets')
  async listPrivateAssets(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(
        `SELECT id, orgao_id, ug_id, owner_name, owner_cpf_masked, description, entry_at,
                exit_owner_consent, exit_manager_authorization, status, exited_at
         FROM private_assets ORDER BY entry_at DESC`,
      );
      return res.rows;
    });
  }

  @Post('private-assets')
  @Roles('GESTOR_BENS_MOVEIS', 'AGENTE_BENS_MOVEIS', 'TITULAR_UG')
  async registerPrivateAsset(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(createPrivateAssetSchema, body);
    const id = generateUuidV7();
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      await client.query(
        `INSERT INTO private_assets (
          id, orgao_id, ug_id, owner_name, owner_cpf_encrypted, owner_cpf_masked, description
        ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          id,
          auth.tenantContext.orgaoId,
          auth.tenantContext.ugId,
          dto.ownerName,
          this.crypto.encrypt(dto.ownerCpf),
          maskCpf(dto.ownerCpf),
          dto.description,
        ],
      );
      await appendAuditLog(client, auth.tenantContext, {
        action: 'PRIVATE_ASSET_REGISTERED',
        entityType: 'private_assets',
        entityId: id,
        afterJson: { ownerName: dto.ownerName, cpfMasked: maskCpf(dto.ownerCpf), description: dto.description },
      });
      return { id, cpfMasked: maskCpf(dto.ownerCpf), status: 'EM_GUARDA' };
    });
  }

  @Post('private-assets/:id/exit')
  @Roles('GESTOR_BENS_MOVEIS', 'AGENTE_BENS_MOVEIS', 'TITULAR_UG')
  async authorizePrivateAssetExit(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(exitPrivateAssetSchema, body);
    try {
      assertPrivateAssetExitDualConsent(dto);
    } catch (err) {
      if (err instanceof SodViolationError) {
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      throw err;
    }

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(
        `UPDATE private_assets
         SET exit_owner_consent = true, exit_manager_authorization = true,
             exit_authorized_by_user_id = $2, status = 'SAIDA_AUTORIZADA', exited_at = now()
         WHERE id = $1 RETURNING id`,
        [id, auth.userId],
      );
      if (!res.rows[0]) throw new NotFoundException('Bem particular não encontrado.');
      await appendAuditLog(client, auth.tenantContext, {
        action: 'PRIVATE_ASSET_EXIT_AUTHORIZED',
        entityType: 'private_assets',
        entityId: id,
        afterJson: dto,
      });
      return { id, status: 'SAIDA_AUTORIZADA' };
    });
  }
}
