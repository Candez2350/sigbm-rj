import {
  CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { DecretoRole } from '@sigbm/domain';
import {
  REQUIRE_STEP_UP_KEY,
  ROLES_KEY,
  type AuthenticatedRequest,
} from './auth-context.js';

@Injectable()
export class RbacPolicyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const auth = req.auth;
    if (!auth) {
      throw new UnauthorizedException('Autenticação obrigatória.');
    }

    const requiredRoles = this.reflector.getAllAndOverride<DecretoRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (requiredRoles && requiredRoles.length > 0) {
      const hasRole = auth.roles.some((r) => requiredRoles.includes(r));
      if (!hasRole) {
        throw new ForbiddenException({
          code: 'RBAC_ROLE_DENIED',
          message: `Acesso negado. Papéis exigidos: ${requiredRoles.join(', ')}.`,
        });
      }
    }

    const requireStepUp = this.reflector.getAllAndOverride<boolean | undefined>(
      REQUIRE_STEP_UP_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (requireStepUp) {
      const now = Date.now();
      if (!auth.stepUpUntil || auth.stepUpUntil < now) {
        throw new ForbiddenException({
          code: 'STEP_UP_REQUIRED',
          message: 'Ato crítico exige reautenticação MFA recente (step-up authentication).',
        });
      }
    }

    return true;
  }
}
