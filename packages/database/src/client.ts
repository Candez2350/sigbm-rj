import pg from 'pg';
import {
  GENESIS_AUDIT_HASH,
  computeAuditEntryHash,
  generateUuidV7,
  type AccessScope,
  type DecretoRole,
} from '@sigbm/domain';

const { Pool } = pg;

export type DbPool = pg.Pool;
export type DbClient = pg.PoolClient;

export interface TenantDbContext {
  userId: string;
  role: DecretoRole;
  accessScope: AccessScope;
  orgaoId: string | null;
  ugId: string | null;
  uaId?: string | null;
  subunidadeId?: string | null;
  unitId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AppendAuditInput {
  action: string;
  entityType: string;
  entityId: string;
  beforeJson?: unknown;
  afterJson?: unknown;
  seiReference?: string | null;
  orgaoIdOverride?: string | null;
  ugIdOverride?: string | null;
}

const AUDIT_ADVISORY_LOCK_KEY = 4928901; // Decree 49.289

export function createAppPool(connectionString: string = getAppDatabaseUrl()): DbPool {
  return new Pool({ connectionString, max: 20 });
}

export function createAdminPool(connectionString: string = getAdminDatabaseUrl()): DbPool {
  return new Pool({ connectionString, max: 5 });
}

export function getAppDatabaseUrl(): string {
  return (
    process.env['DATABASE_URL'] ?? 'postgres://sigbm_app:sigbm_app_pass@localhost:5432/sigbm_rj'
  );
}

export function getAdminDatabaseUrl(): string {
  return (
    process.env['DATABASE_ADMIN_URL'] ?? 'postgres://postgres:postgres@localhost:5432/sigbm_rj'
  );
}

/**
 * Sets transaction-local tenant context variables for PostgreSQL RLS enforcement.
 */
export async function applyTenantContext(client: DbClient, ctx: TenantDbContext): Promise<void> {
  await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [ctx.userId ?? '']);
  await client.query(`SELECT set_config('app.access_scope', $1, true)`, [ctx.accessScope]);
  await client.query(`SELECT set_config('app.current_orgao_id', $1, true)`, [ctx.orgaoId ?? '']);
  await client.query(`SELECT set_config('app.current_ug_id', $1, true)`, [ctx.ugId ?? '']);
  await client.query(`SELECT set_config('app.current_ua_id', $1, true)`, [ctx.uaId ?? '']);
  await client.query(`SELECT set_config('app.current_subunidade_id', $1, true)`, [
    ctx.subunidadeId ?? '',
  ]);
}

/**
 * Appends an immutable, hash-chained audit record inside the caller's active SQL transaction.
 * Uses pg_advisory_xact_lock to serialize chain linkage safely across concurrent transactions.
 */
export async function appendAuditLog(
  client: DbClient,
  ctx: TenantDbContext,
  input: AppendAuditInput,
): Promise<{ id: string; entryHash: string }> {
  await client.query('SELECT pg_advisory_xact_lock($1)', [AUDIT_ADVISORY_LOCK_KEY]);

  const prevRes = await client.query<{ entry_hash: string }>(
    `SELECT entry_hash FROM audit_logs ORDER BY seq DESC LIMIT 1`,
  );
  const prevHash = prevRes.rows[0]?.entry_hash ?? GENESIS_AUDIT_HASH;

  const id = generateUuidV7();
  const createdAt = new Date().toISOString();
  const orgaoId = input.orgaoIdOverride !== undefined ? input.orgaoIdOverride : ctx.orgaoId;
  const ugId = input.ugIdOverride !== undefined ? input.ugIdOverride : ctx.ugId;
  const unitId = ctx.unitId ?? ctx.subunidadeId ?? ctx.uaId ?? ctx.ugId ?? ctx.orgaoId ?? null;

  const entryHash = computeAuditEntryHash(prevHash, {
    id,
    actorId: ctx.userId,
    roleAtTime: ctx.role,
    unitId,
    orgaoId,
    ugId,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    beforeJson: input.beforeJson ?? null,
    afterJson: input.afterJson ?? null,
    ipAddress: ctx.ipAddress ?? null,
    userAgent: ctx.userAgent ?? null,
    seiReference: input.seiReference ?? null,
    createdAt,
  });

  await client.query(
    `INSERT INTO audit_logs (
      id, actor_id, role_at_time, unit_id, orgao_id, ug_id, ua_id, subunidade_id,
      action, entity_type, entity_id, before_json, after_json, ip_address, user_agent,
      sei_reference, prev_hash, entry_hash, created_at
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19
    )`,
    [
      id,
      ctx.userId,
      ctx.role,
      unitId,
      orgaoId,
      ugId,
      ctx.uaId ?? null,
      ctx.subunidadeId ?? null,
      input.action,
      input.entityType,
      input.entityId,
      input.beforeJson !== undefined ? JSON.stringify(input.beforeJson) : null,
      input.afterJson !== undefined ? JSON.stringify(input.afterJson) : null,
      ctx.ipAddress ?? null,
      ctx.userAgent ?? null,
      input.seiReference ?? null,
      prevHash,
      entryHash,
      createdAt,
    ],
  );

  return { id, entryHash };
}

export class TransactionManager {
  constructor(private readonly pool: DbPool) {}

  async runInTenantContext<T>(
    ctx: TenantDbContext,
    fn: (client: DbClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await applyTenantContext(client, ctx);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
