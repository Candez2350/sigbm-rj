import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NextFunction, Response } from 'express';
import { DatabaseService } from './common/database.service.js';
import { RbacPolicyGuard } from './common/rbac-policy.guard.js';
import type { AuthenticatedRequest } from './common/auth-context.js';
import { AuthController, extractAuthFromRequest } from './modules/auth/auth.controller.js';
import { GovernanceController } from './modules/governance/governance.controller.js';
import { HealthController } from './modules/health.controller.js';
import { SIGRH_AUTH_PORT } from './ports/sigrh-auth.port.js';
import { DOERJ_PORT } from './ports/doerj.port.js';
import { MockSigrhAuthAdapter } from './adapters/mock-sigrh-auth.adapter.js';
import { MockDoerjAdapter } from './adapters/mock-doerj.adapter.js';

@Module({
  controllers: [HealthController, AuthController, GovernanceController],
  providers: [
    DatabaseService,
    MockSigrhAuthAdapter,
    MockDoerjAdapter,
    { provide: SIGRH_AUTH_PORT, useExisting: MockSigrhAuthAdapter },
    { provide: DOERJ_PORT, useExisting: MockDoerjAdapter },
    RbacPolicyGuard,
  ],
  exports: [DatabaseService, SIGRH_AUTH_PORT, DOERJ_PORT, RbacPolicyGuard],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply((req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
        extractAuthFromRequest(req);
        next();
      })
      .forRoutes('*');
  }
}

export { APP_GUARD };
