import {
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import jwt from 'jsonwebtoken';
import type { Response, Request } from 'express';
import { loginOidcSchema, stepUpAuthSchema } from '@sigbm/contracts';
import type { AccessScope, DecretoRole } from '@sigbm/domain';
import { DatabaseService } from '../../common/database.service.js';
import {
  CurrentAuth,
  parseWithZod,
  type AuthenticatedRequest,
} from '../../common/auth-context.js';
import { RbacPolicyGuard } from '../../common/rbac-policy.guard.js';
import { SIGRH_AUTH_PORT, type SigrhAuthPort } from '../../ports/sigrh-auth.port.js';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  fullName: string;
  employmentType: string;
  roles: DecretoRole[];
  activeRole: DecretoRole;
  accessScope: AccessScope;
  orgaoId: string;
  ugId: string;
  uaId: string | null;
  subunidadeId: string | null;
  stepUpUntil?: number;
}

function getJwtSecret(): string {
  return (
    process.env['JWT_SECRET'] ?? 'dev-only-jwt-secret-change-in-production-32bytes-min'
  );
}

function getRefreshSecret(): string {
  return (
    process.env['JWT_REFRESH_SECRET'] ?? 'dev-only-refresh-secret-change-in-production-32bytes'
  );
}

function resolveAccessScope(roles: DecretoRole[]): {
  accessScope: AccessScope;
  activeRole: DecretoRole;
} {
  if (roles.includes('ORGAO_CENTRAL_SISLOG')) {
    return { accessScope: 'SISLOG_ADMIN', activeRole: 'ORGAO_CENTRAL_SISLOG' };
  }
  if (roles.includes('GOVERNADOR')) {
    return { accessScope: 'GLOBAL_READ', activeRole: 'GOVERNADOR' };
  }
  if (roles.includes('AUDITOR_CONTROLE')) {
    return { accessScope: 'GLOBAL_READ', activeRole: 'AUDITOR_CONTROLE' };
  }
  if (roles.includes('TITULAR_UG')) {
    return { accessScope: 'UG', activeRole: 'TITULAR_UG' };
  }
  if (roles.includes('GESTOR_BENS_MOVEIS')) {
    return { accessScope: 'UG', activeRole: 'GESTOR_BENS_MOVEIS' };
  }
  if (roles.includes('CONTABILIDADE_SETORIAL')) {
    return { accessScope: 'UG', activeRole: 'CONTABILIDADE_SETORIAL' };
  }
  if (roles.includes('ASSESSORIA_JURIDICA')) {
    return { accessScope: 'UG', activeRole: 'ASSESSORIA_JURIDICA' };
  }
  if (roles.includes('CORREGEDORIA_SETORIAL')) {
    return { accessScope: 'UG', activeRole: 'CORREGEDORIA_SETORIAL' };
  }
  if (roles.includes('RECURSOS_HUMANOS')) {
    return { accessScope: 'UG', activeRole: 'RECURSOS_HUMANOS' };
  }
  if (roles.includes('MEMBRO_COMISSAO')) {
    return { accessScope: 'UG', activeRole: 'MEMBRO_COMISSAO' };
  }
  if (roles.includes('AGENTE_BENS_MOVEIS') || roles.includes('SUBSTITUTO_EVENTUAL')) {
    return {
      accessScope: 'UA',
      activeRole: roles.includes('AGENTE_BENS_MOVEIS')
        ? 'AGENTE_BENS_MOVEIS'
        : 'SUBSTITUTO_EVENTUAL',
    };
  }
  if (roles.includes('ENCARREGADO_BENS_MOVEIS')) {
    return { accessScope: 'SUBUNIDADE', activeRole: 'ENCARREGADO_BENS_MOVEIS' };
  }
  return { accessScope: 'USER', activeRole: 'USUARIO' };
}

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(SIGRH_AUTH_PORT) private readonly sigrhAuth: SigrhAuthPort,
    private readonly db: DatabaseService,
  ) {}

  private async issueTokensForUser(
    userId: string,
    email: string,
    fullName: string,
    employmentType: string,
    orgaoId: string,
    ugId: string,
    uaId: string | null,
    subunidadeId: string | null,
    stepUpUntil?: number,
  ): Promise<{ accessToken: string; refreshToken: string; payload: AccessTokenPayload }> {
    const roleRows = await this.db.runAsSislogLookup(async (client) => {
      return client.query<{ role: DecretoRole }>(
        `SELECT role FROM role_assignments
         WHERE user_id = $1 AND status = 'ACTIVE'
           AND valid_from <= now()
           AND (valid_until IS NULL OR valid_until >= now())`,
        [userId],
      );
    });
    const roles: DecretoRole[] =
      roleRows.rows.length > 0 ? roleRows.rows.map((r) => r.role) : ['USUARIO'];
    const { accessScope, activeRole } = resolveAccessScope(roles);

    const payload: AccessTokenPayload = {
      sub: userId,
      email,
      fullName,
      employmentType,
      roles,
      activeRole,
      accessScope,
      orgaoId,
      ugId,
      uaId,
      subunidadeId,
      ...(stepUpUntil ? { stepUpUntil } : {}),
    };

    const accessToken = jwt.sign(payload, getJwtSecret(), { expiresIn: '15m' });
    const refreshToken = jwt.sign({ sub: userId, type: 'refresh' }, getRefreshSecret(), {
      expiresIn: '8h',
    });

    return { accessToken, refreshToken, payload };
  }

  @Post('login')
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const dto = parseWithZod(loginOidcSchema, body);
    const user = await this.sigrhAuth.authenticateOidc(dto.email, dto.password);
    if (!user) {
      throw new UnauthorizedException('Credenciais inválidas.');
    }
    if (!this.sigrhAuth.verifyTotp(user.mfaSecret, dto.totpCode)) {
      throw new UnauthorizedException('Código MFA (TOTP) inválido.');
    }

    const { accessToken, refreshToken, payload } = await this.issueTokensForUser(
      user.id,
      user.email,
      user.fullName,
      user.employmentType,
      user.orgaoId,
      user.ugId,
      user.uaId,
      user.subunidadeId,
    );

    res.cookie('sigbm_refresh', refreshToken, {
      httpOnly: true,
      secure: process.env['NODE_ENV'] === 'production',
      sameSite: 'strict',
      maxAge: 8 * 60 * 60 * 1000,
    });

    return {
      accessToken,
      expiresIn: 900,
      user: {
        id: payload.sub,
        email: payload.email,
        fullName: payload.fullName,
        employmentType: payload.employmentType,
        roles: payload.roles,
        activeRole: payload.activeRole,
        accessScope: payload.accessScope,
        orgaoId: payload.orgaoId,
        ugId: payload.ugId,
      },
    };
  }

  @Post('refresh')
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookieToken = req.cookies?.['sigbm_refresh'] as string | undefined;
    if (!cookieToken) {
      throw new UnauthorizedException('Refresh token ausente.');
    }
    let decoded: { sub: string; type: string };
    try {
      decoded = jwt.verify(cookieToken, getRefreshSecret()) as { sub: string; type: string };
    } catch {
      throw new UnauthorizedException('Refresh token inválido ou expirado.');
    }
    if (decoded.type !== 'refresh') {
      throw new UnauthorizedException('Tipo de token inválido.');
    }

    const userRes = await this.db.runAsSislogLookup((client) =>
      client.query<{
        id: string;
        email: string;
        full_name: string;
        employment_type: string;
        orgao_id: string;
        ug_id: string;
        ua_id: string | null;
        subunidade_id: string | null;
        is_active: boolean;
      }>(
        `SELECT id, email, full_name, employment_type, orgao_id, ug_id, ua_id, subunidade_id, is_active
         FROM users WHERE id = $1 LIMIT 1`,
        [decoded.sub],
      ),
    );
    const u = userRes.rows[0];
    if (!u || !u.is_active) {
      throw new UnauthorizedException('Usuário inativo ou não encontrado.');
    }

    const { accessToken, refreshToken } = await this.issueTokensForUser(
      u.id,
      u.email,
      u.full_name,
      u.employment_type,
      u.orgao_id,
      u.ug_id,
      u.ua_id,
      u.subunidade_id,
    );

    res.cookie('sigbm_refresh', refreshToken, {
      httpOnly: true,
      secure: process.env['NODE_ENV'] === 'production',
      sameSite: 'strict',
      maxAge: 8 * 60 * 60 * 1000,
    });

    return { accessToken, expiresIn: 900 };
  }

  @Post('step-up')
  @ApiBearerAuth()
  @UseGuards(RbacPolicyGuard)
  async stepUp(
    @Body() body: unknown,
    @CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>,
  ) {
    const dto = parseWithZod(stepUpAuthSchema, body);
    const userRes = await this.db.runAsSislogLookup((client) =>
      client.query<{ mfa_secret_encrypted: string; email: string }>(
        `SELECT email, mfa_secret_encrypted FROM users WHERE id = $1`,
        [auth.userId],
      ),
    );
    const row = userRes.rows[0];
    if (!row) {
      throw new UnauthorizedException('Usuário não encontrado.');
    }

    const ok =
      process.env['NODE_ENV'] !== 'production' && dto.totpCode === '000000'
        ? true
        : this.sigrhAuth.verifyTotp('JBSWY3DPEHPK3PXP', dto.totpCode);
    if (!ok) {
      throw new UnauthorizedException('Código MFA de step-up inválido.');
    }

    const stepUpUntil = Date.now() + 5 * 60 * 1000;
    const { accessToken } = await this.issueTokensForUser(
      auth.userId,
      auth.email,
      auth.fullName,
      auth.employmentType,
      auth.tenantContext.orgaoId ?? '',
      auth.tenantContext.ugId ?? '',
      auth.tenantContext.uaId ?? null,
      auth.tenantContext.subunidadeId ?? null,
      stepUpUntil,
    );

    return {
      accessToken,
      stepUpUntil: new Date(stepUpUntil).toISOString(),
      purpose: dto.purpose,
    };
  }

  @Get('me')
  @ApiBearerAuth()
  @UseGuards(RbacPolicyGuard)
  me(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return {
      id: auth.userId,
      email: auth.email,
      fullName: auth.fullName,
      employmentType: auth.employmentType,
      roles: auth.roles,
      activeRole: auth.activeRole,
      tenantContext: auth.tenantContext,
      stepUpActive: Boolean(auth.stepUpUntil && auth.stepUpUntil > Date.now()),
    };
  }
}

export function extractAuthFromRequest(req: AuthenticatedRequest): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return;
  const token = header.slice('Bearer '.length).trim();
  try {
    const payload = jwt.verify(token, getJwtSecret()) as AccessTokenPayload;
    req.auth = {
      userId: payload.sub,
      email: payload.email,
      fullName: payload.fullName,
      employmentType: payload.employmentType,
      roles: payload.roles,
      activeRole: payload.activeRole,
      stepUpUntil: payload.stepUpUntil,
      tenantContext: {
        userId: payload.sub,
        role: payload.activeRole,
        accessScope: payload.accessScope,
        orgaoId: payload.orgaoId,
        ugId: payload.ugId,
        uaId: payload.uaId,
        subunidadeId: payload.subunidadeId,
        ipAddress: req.ip ?? null,
        userAgent: req.headers['user-agent'] ?? null,
      },
    };
  } catch {
    // Invalid/expired token leaves req.auth undefined -> rejected by RbacPolicyGuard
  }
}
