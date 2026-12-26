import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  assignRoleSchema,
  auditQuerySchema,
  createCommissionSchema,
  createOrgUnitSchema,
} from '@sigbm/contracts';
import { appendAuditLog } from '@sigbm/database';
import {
  SodViolationError,
  assertGestorAccountantExclusivity,
  generateUuidV7,
  resolveOperationalAuthorityUnit,
  validateCommissionComposition,
  verifyAuditChain,
  type AuditChainEntry,
  type DecretoRole,
  type EmploymentType,
  type OrgUnitHierarchyNode,
  type RoleAssignmentSnapshot,
} from '@sigbm/domain';
import {
  CurrentAuth,
  Roles,
  parseWithZod,
  type AuthenticatedRequest,
} from '../../common/auth-context.js';
import { DatabaseService } from '../../common/database.service.js';
import { RbacPolicyGuard } from '../../common/rbac-policy.guard.js';
import { DOERJ_PORT, type DoerjPort } from '../../ports/doerj.port.js';

@ApiTags('Governance')
@ApiBearerAuth()
@UseGuards(RbacPolicyGuard)
@Controller()
export class GovernanceController {
  constructor(
    private readonly db: DatabaseService,
    @Inject(DOERJ_PORT) private readonly doerj: DoerjPort,
  ) {}

  @Get('org-units')
  async listOrgUnits(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query<{
        id: string;
        parent_id: string | null;
        orgao_id: string | null;
        ug_id: string | null;
        ua_id: string | null;
        subunidade_id: string | null;
        type: OrgUnitHierarchyNode['type'];
        code_ug: string | null;
        name: string;
        has_structured_asset_sector: boolean;
        is_rented_property: boolean;
      }>(`SELECT * FROM organizational_units ORDER BY created_at ASC`);

      const byId = new Map<string, OrgUnitHierarchyNode>(
        res.rows.map((r) => [
          r.id,
          {
            id: r.id,
            parentId: r.parent_id,
            type: r.type,
            ugId: r.ug_id,
            hasStructuredAssetSector: r.has_structured_asset_sector,
          },
        ]),
      );

      return res.rows.map((r) => {
        const node = byId.get(r.id)!;
        const authority = resolveOperationalAuthorityUnit(node, byId);
        return {
          ...r,
          operationalAuthorityUnitId: authority.authorityUnitId,
          inheritedFromUg: authority.inheritedFromUg,
        };
      });
    });
  }

  @Post('org-units')
  @Roles('ORGAO_CENTRAL_SISLOG', 'TITULAR_UG')
  async createOrgUnit(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(createOrgUnitSchema, body);
    const id = generateUuidV7();
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      await client.query(
        `INSERT INTO organizational_units (
          id, parent_id, orgao_id, ug_id, ua_id, subunidade_id, type, code_ug, name,
          has_structured_asset_sector, is_rented_property
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          id,
          dto.parentId,
          dto.orgaoId ?? auth.tenantContext.orgaoId,
          dto.ugId ?? auth.tenantContext.ugId,
          dto.type === 'UA' ? id : null,
          dto.type === 'SUBUNIDADE' ? id : null,
          dto.type,
          dto.codeUg ?? null,
          dto.name,
          dto.hasStructuredAssetSector,
          dto.isRentedProperty,
        ],
      );
      await appendAuditLog(client, auth.tenantContext, {
        action: 'ORG_UNIT_CREATED',
        entityType: 'organizational_units',
        entityId: id,
        afterJson: dto,
      });
      return { id, ...dto };
    });
  }

  @Get('users')
  async listUsers(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(
        `SELECT id, orgao_id, ug_id, ua_id, subunidade_id, email, full_name, registration_number,
                cpf_masked, employment_type, immediate_supervisor_id, is_active
         FROM users ORDER BY full_name ASC`,
      );
      return res.rows;
    });
  }

  @Get('roles')
  async listRoles(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const res = await client.query(
        `SELECT ra.*, u.full_name, u.employment_type
         FROM role_assignments ra
         JOIN users u ON u.id = ra.user_id
         ORDER BY ra.created_at DESC`,
      );
      return res.rows;
    });
  }

  @Post('roles')
  @Roles('ORGAO_CENTRAL_SISLOG', 'TITULAR_UG')
  async assignRole(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(assignRoleSchema, body);
    const id = generateUuidV7();

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const existingRes = await client.query<{
        user_id: string;
        unit_id: string;
        ug_id: string;
        role: DecretoRole;
        status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
        valid_from: Date;
        valid_until: Date | null;
      }>(
        `SELECT user_id, unit_id, ug_id, role, status, valid_from, valid_until
         FROM role_assignments WHERE user_id = $1 AND ug_id = $2`,
        [dto.userId, dto.ugId],
      );

      const snapshots: RoleAssignmentSnapshot[] = existingRes.rows.map((r) => ({
        userId: r.user_id,
        unitId: r.unit_id,
        ugId: r.ug_id,
        role: r.role,
        status: r.status,
        validFrom: new Date(r.valid_from),
        validUntil: r.valid_until ? new Date(r.valid_until) : null,
      }));

      try {
        assertGestorAccountantExclusivity(
          snapshots,
          dto.userId,
          dto.ugId,
          dto.role,
          new Date(dto.validFrom),
        );
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }

      if (dto.doerjActNumber) {
        const verified = await this.doerj.verifyPublication(dto.doerjActNumber);
        if (!verified.verified) {
          throw new BadRequestException({
            code: 'DOERJ_INVALID',
            message: 'Número de ato do DOERJ inválido.',
          });
        }
      }

      await client.query(
        `INSERT INTO role_assignments (
          id, user_id, unit_id, orgao_id, ug_id, ua_id, subunidade_id, role,
          is_substitute, substituting_assignment_id, doerj_act_number, doerj_published_at,
          valid_from, valid_until, status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'ACTIVE')`,
        [
          id,
          dto.userId,
          dto.unitId,
          dto.orgaoId,
          dto.ugId,
          dto.uaId ?? null,
          dto.subunidadeId ?? null,
          dto.role,
          dto.isSubstitute,
          dto.substitutingAssignmentId ?? null,
          dto.doerjActNumber ?? null,
          dto.doerjPublishedAt ?? null,
          dto.validFrom,
          dto.validUntil ?? null,
        ],
      );

      await appendAuditLog(client, auth.tenantContext, {
        action: 'ROLE_ASSIGNED',
        entityType: 'role_assignments',
        entityId: id,
        afterJson: dto,
        seiReference: dto.doerjActNumber ?? null,
      });

      return { id, ...dto, status: 'ACTIVE' };
    });
  }

  @Get('commissions')
  async listCommissions(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const commRes = await client.query(`SELECT * FROM commissions ORDER BY created_at DESC`);
      const memberRes = await client.query(
        `SELECT cm.*, u.full_name, u.email FROM commission_members cm JOIN users u ON u.id = cm.user_id`,
      );
      return commRes.rows.map((c) => ({
        ...c,
        members: memberRes.rows.filter((m) => m.commission_id === c.id),
      }));
    });
  }

  @Post('commissions')
  @Roles('ORGAO_CENTRAL_SISLOG', 'TITULAR_UG')
  async createCommission(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(createCommissionSchema, body);
    const id = generateUuidV7();

    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const custodiansRes = await client.query<{ user_id: string }>(
        `SELECT user_id FROM role_assignments
         WHERE unit_id = $1
           AND status = 'ACTIVE'
           AND role IN ('GESTOR_BENS_MOVEIS', 'AGENTE_BENS_MOVEIS', 'ENCARREGADO_BENS_MOVEIS')`,
        [dto.targetUnitId],
      );

      // Verify actual employment_type from users table (zero trust against client spoofing)
      const userIds = dto.members.map((m) => m.userId);
      const usersRes = await client.query<{ id: string; employment_type: EmploymentType }>(
        `SELECT id, employment_type FROM users WHERE id = ANY($1::uuid[])`,
        [userIds],
      );
      const userTypeMap = new Map(usersRes.rows.map((u) => [u.id, u.employment_type]));

      const normalizedMembers = dto.members.map((m) => ({
        userId: m.userId,
        employmentType: userTypeMap.get(m.userId) ?? m.employmentType,
        technicalQualification: m.technicalQualification ?? null,
        hasExternalTechnicalJustification: m.hasExternalTechnicalJustification,
      }));

      try {
        validateCommissionComposition({
          targetUnitId: dto.targetUnitId,
          doerjActNumber: dto.doerjActNumber,
          members: normalizedMembers,
          activeAssetCustodiansForTargetUnit: custodiansRes.rows.map((r) => r.user_id),
        });
      } catch (err) {
        if (err instanceof SodViolationError) {
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }

      const verified = await this.doerj.verifyPublication(dto.doerjActNumber);
      if (!verified.verified) {
        throw new BadRequestException({
          code: 'DOERJ_INVALID',
          message: 'Ato DOERJ inválido ou não localizado.',
        });
      }

      await client.query(
        `INSERT INTO commissions (
          id, orgao_id, ug_id, target_unit_id, name, purpose, permanency,
          doerj_act_number, valid_from, valid_until, status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'ACTIVE')`,
        [
          id,
          dto.orgaoId,
          dto.ugId,
          dto.targetUnitId,
          dto.name,
          dto.purpose,
          dto.permanency,
          dto.doerjActNumber,
          dto.validFrom,
          dto.validUntil ?? null,
        ],
      );

      for (const m of normalizedMembers) {
        await client.query(
          `INSERT INTO commission_members (
            id, commission_id, orgao_id, ug_id, user_id, employment_type,
            technical_qualification, has_external_technical_justification
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [
            generateUuidV7(),
            id,
            dto.orgaoId,
            dto.ugId,
            m.userId,
            m.employmentType,
            m.technicalQualification,
            m.hasExternalTechnicalJustification,
          ],
        );
      }

      await appendAuditLog(client, auth.tenantContext, {
        action: 'COMMISSION_CREATED',
        entityType: 'commissions',
        entityId: id,
        afterJson: { ...dto, members: normalizedMembers },
        seiReference: dto.doerjActNumber,
      });

      return { id, ...dto, members: normalizedMembers, status: 'ACTIVE' };
    });
  }

  @Get('audit-logs')
  @Roles('ORGAO_CENTRAL_SISLOG', 'AUDITOR_CONTROLE', 'GOVERNADOR', 'TITULAR_UG', 'GESTOR_BENS_MOVEIS')
  async listAuditLogs(
    @Query() query: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const q = parseWithZod(auditQuerySchema, query);
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const clauses: string[] = [];
      const params: unknown[] = [];

      if (q.entityType) {
        params.push(q.entityType);
        clauses.push(`entity_type = $${params.length}`);
      }
      if (q.entityId) {
        params.push(q.entityId);
        clauses.push(`entity_id = $${params.length}`);
      }
      if (q.actorId) {
        params.push(q.actorId);
        clauses.push(`actor_id = $${params.length}`);
      }
      if (q.action) {
        params.push(q.action);
        clauses.push(`action = $${params.length}`);
      }

      params.push(q.limit);
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const res = await client.query(
        `SELECT * FROM audit_logs ${where} ORDER BY seq DESC LIMIT $${params.length}`,
        params,
      );

      // Mandatory access log when external control queries global trail
      if (auth.activeRole === 'AUDITOR_CONTROLE') {
        await appendAuditLog(client, auth.tenantContext, {
          action: 'AUDIT_TRAIL_READ',
          entityType: 'audit_logs',
          entityId: auth.userId,
          afterJson: { filters: q, returnedCount: res.rowCount },
        });
      }

      return res.rows;
    });
  }

  @Get('audit-logs/verify')
  @Roles('ORGAO_CENTRAL_SISLOG', 'AUDITOR_CONTROLE', 'TITULAR_UG', 'GESTOR_BENS_MOVEIS')
  async verifyAuditLogs(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runAsSislogLookup(async (client) => {
      const res = await client.query<{
        id: string;
        actor_id: string;
        role_at_time: string;
        unit_id: string | null;
        orgao_id: string | null;
        ug_id: string | null;
        action: string;
        entity_type: string;
        entity_id: string;
        before_json: unknown;
        after_json: unknown;
        ip_address: string | null;
        user_agent: string | null;
        sei_reference: string | null;
        created_at: Date;
        prev_hash: string;
        entry_hash: string;
      }>(`SELECT * FROM audit_logs ORDER BY seq ASC`);

      const entries: AuditChainEntry[] = res.rows.map((r) => ({
        id: r.id,
        actorId: r.actor_id,
        roleAtTime: r.role_at_time,
        unitId: r.unit_id,
        orgaoId: r.orgao_id,
        ugId: r.ug_id,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        beforeJson: r.before_json,
        afterJson: r.after_json,
        ipAddress: r.ip_address,
        userAgent: r.user_agent,
        seiReference: r.sei_reference,
        createdAt: new Date(r.created_at).toISOString(),
        prevHash: r.prev_hash,
        entryHash: r.entry_hash,
      }));

      const verification = verifyAuditChain(entries);
      if (auth.activeRole === 'AUDITOR_CONTROLE') {
        await appendAuditLog(client, auth.tenantContext, {
          action: 'AUDIT_CHAIN_VERIFIED',
          entityType: 'audit_logs',
          entityId: auth.userId,
          afterJson: verification,
        });
      }
      return verification;
    });
  }
}
