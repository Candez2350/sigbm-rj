import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NextFunction, Response } from 'express';
import { DatabaseService } from './common/database.service.js';
import { RbacPolicyGuard } from './common/rbac-policy.guard.js';
import type { AuthenticatedRequest } from './common/auth-context.js';
import { AuthController, extractAuthFromRequest } from './modules/auth/auth.controller.js';
import { GovernanceController } from './modules/governance/governance.controller.js';
import { HealthController } from './modules/health.controller.js';
import { IngressController } from './modules/ingress/ingress.controller.js';
import { SlaWorkerService } from './modules/ingress/sla-worker.service.js';
import { CustodyController } from './modules/custody/custody.controller.js';
import { InventoryController } from './modules/inventory/inventory.controller.js';
import { AccountingController } from './modules/accounting/accounting.controller.js';
import { DisposalController } from './modules/disposal/disposal.controller.js';
import { ExternalMovementsController } from './modules/disposal/external-movements.controller.js';
import { ObservabilityController } from './common/observability.js';
import { SIGRH_AUTH_PORT } from './ports/sigrh-auth.port.js';
import { DOERJ_PORT } from './ports/doerj.port.js';
import { ANTIVIRUS_PORT, STORAGE_PORT } from './ports/storage.port.js';
import { SEI_RJ_PORT } from './ports/sei-rj.port.js';
import { SIAFE_PORT } from './ports/siafe-contabilidade.port.js';
import { MockSigrhAuthAdapter } from './adapters/mock-sigrh-auth.adapter.js';
import { MockDoerjAdapter } from './adapters/mock-doerj.adapter.js';
import { MockClamAvAdapter, MockStorageAdapter } from './adapters/mock-storage.adapter.js';
import { MockSeiRjAdapter } from './adapters/mock-sei-rj.adapter.js';
import { MockSiafeAdapter } from './adapters/mock-siafe.adapter.js';

@Module({
  controllers: [
    HealthController,
    ObservabilityController,
    AuthController,
    GovernanceController,
    IngressController,
    CustodyController,
    InventoryController,
    AccountingController,
    DisposalController,
    ExternalMovementsController,
  ],
  providers: [
    DatabaseService,
    SlaWorkerService,
    MockSigrhAuthAdapter,
    MockDoerjAdapter,
    MockStorageAdapter,
    MockClamAvAdapter,
    MockSeiRjAdapter,
    MockSiafeAdapter,
    { provide: SIGRH_AUTH_PORT, useExisting: MockSigrhAuthAdapter },
    { provide: DOERJ_PORT, useExisting: MockDoerjAdapter },
    { provide: STORAGE_PORT, useExisting: MockStorageAdapter },
    { provide: ANTIVIRUS_PORT, useExisting: MockClamAvAdapter },
    { provide: SEI_RJ_PORT, useExisting: MockSeiRjAdapter },
    { provide: SIAFE_PORT, useExisting: MockSiafeAdapter },
    RbacPolicyGuard,
  ],
  exports: [
    DatabaseService,
    SlaWorkerService,
    SIGRH_AUTH_PORT,
    DOERJ_PORT,
    STORAGE_PORT,
    ANTIVIRUS_PORT,
    SEI_RJ_PORT,
    SIAFE_PORT,
    RbacPolicyGuard,
  ],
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
