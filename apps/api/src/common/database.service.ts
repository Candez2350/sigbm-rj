import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  TransactionManager,
  createAppPool,
  type DbClient,
  type DbPool,
  type TenantDbContext,
} from '@sigbm/database';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly pool: DbPool;
  private readonly txManager: TransactionManager;

  constructor() {
    this.pool = createAppPool();
    this.txManager = new TransactionManager(this.pool);
  }

  getPool(): DbPool {
    return this.pool;
  }

  async runInTenantContext<T>(
    ctx: TenantDbContext,
    fn: (client: DbClient) => Promise<T>,
  ): Promise<T> {
    return this.txManager.runInTenantContext(ctx, fn);
  }

  /**
   * Used strictly for pre-authentication identity lookup during login.
   */
  async runAsSislogLookup<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
    return this.txManager.runInTenantContext(
      {
        userId: '00000000-0000-7000-8000-000000000000',
        role: 'ORGAO_CENTRAL_SISLOG',
        accessScope: 'SISLOG_ADMIN',
        orgaoId: null,
        ugId: null,
      },
      fn,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
