import {
  BadRequestException,
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { DecretoRole } from '@sigbm/domain';
import type { TenantDbContext } from '@sigbm/database';
import type { Request } from 'express';
import type { ZodSchema } from 'zod';

export interface AuthenticatedRequest extends Request {
  auth?: {
    userId: string;
    email: string;
    fullName: string;
    employmentType: string;
    roles: DecretoRole[];
    activeRole: DecretoRole;
    tenantContext: TenantDbContext;
    stepUpUntil?: number;
  };
}

export const ROLES_KEY = 'sigbm:roles';
export const REQUIRE_STEP_UP_KEY = 'sigbm:require_step_up';

export const Roles = (...roles: DecretoRole[]) => SetMetadata(ROLES_KEY, roles);
export const RequireStepUp = () => SetMetadata(REQUIRE_STEP_UP_KEY, true);

export const CurrentAuth = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): NonNullable<AuthenticatedRequest['auth']> => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.auth) {
      throw new Error('Auth context missing on protected route');
    }
    return req.auth;
  },
);

export function parseWithZod<T>(schema: ZodSchema<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Dados de entrada inválidos.',
      issues: result.error.issues,
    });
  }
  return result.data;
}
