import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { CurrentAuth, type AuthenticatedRequest } from './auth-context.js';
import { DatabaseService } from './database.service.js';
import { RbacPolicyGuard } from './rbac-policy.guard.js';

// In-memory Prometheus counters (production: export via OpenTelemetry/prom-client)
const metricsState = {
  httpRequestsTotal: 0,
  httpErrorsTotal: 0,
  rateLimitBlockedTotal: 0,
  startedAtMs: Date.now(),
};

const ipWindows = new Map<string, { count: number; resetAt: number }>();

/**
 * Simple sliding-window rate limiter per IP (default: 300 req/min).
 */
export function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
  const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
  const now = Date.now();
  const limit = Number(process.env['RATE_LIMIT_PER_MIN'] ?? 300);
  const entry = ipWindows.get(ip);

  if (!entry || entry.resetAt <= now) {
    ipWindows.set(ip, { count: 1, resetAt: now + 60_000 });
  } else {
    entry.count++;
    if (entry.count > limit) {
      metricsState.rateLimitBlockedTotal++;
      res.status(429).json({
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Limite de requisições excedido. Tente novamente em instantes.',
      });
      return;
    }
  }
  next();
}

/**
 * Structured JSON logger middleware (never logs Authorization headers, cookies or CPFs).
 */
export function structuredLogMiddleware(req: Request, res: Response, next: NextFunction): void {
  const start = Date.now();
  metricsState.httpRequestsTotal++;
  res.on('finish', () => {
    if (res.statusCode >= 400) metricsState.httpErrorsTotal++;
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      method: req.method,
      path: req.originalUrl.split('?')[0],
      status: res.statusCode,
      durationMs: Date.now() - start,
    });
    if (process.env['NODE_ENV'] !== 'test') {
      console.info(line);
    }
  });
  next();
}

@ApiTags('Observability & Dashboard')
@Controller()
export class ObservabilityController {
  constructor(private readonly db: DatabaseService) {}

  @Get('metrics')
  metrics() {
    const uptimeSeconds = Math.floor((Date.now() - metricsState.startedAtMs) / 1000);
    return [
      '# HELP sigbm_http_requests_total Total HTTP requests handled by SIGBM-RJ API',
      '# TYPE sigbm_http_requests_total counter',
      `sigbm_http_requests_total ${metricsState.httpRequestsTotal}`,
      '# HELP sigbm_http_errors_total Total HTTP 4xx/5xx responses',
      '# TYPE sigbm_http_errors_total counter',
      `sigbm_http_errors_total ${metricsState.httpErrorsTotal}`,
      '# HELP sigbm_rate_limit_blocked_total Total requests blocked by rate limiter',
      '# TYPE sigbm_rate_limit_blocked_total counter',
      `sigbm_rate_limit_blocked_total ${metricsState.rateLimitBlockedTotal}`,
      '# HELP sigbm_uptime_seconds Process uptime in seconds',
      '# TYPE sigbm_uptime_seconds gauge',
      `sigbm_uptime_seconds ${uptimeSeconds}`,
    ].join('\n');
  }

  @Get('dashboard/summary')
  @ApiBearerAuth()
  @UseGuards(RbacPolicyGuard)
  async summary(@CurrentAuth() auth: NonNullable<AuthenticatedRequest['auth']>) {
    return this.db.runInTenantContext(auth.tenantContext, async (client) => {
      const assetsRes = await client.query<{
        total_assets: number;
        total_gross: string;
        total_net: string;
        in_use: number;
        in_disposal: number;
        written_off: number;
      }>(`
        SELECT
          count(*)::int AS total_assets,
          COALESCE(sum(acquisition_value + revaluation_adjustment), 0)::numeric(15,2)::text AS total_gross,
          COALESCE(sum(net_book_value), 0)::numeric(15,2)::text AS total_net,
          count(*) FILTER (WHERE status IN ('EM_USO','EM_USO_CAUTELADO'))::int AS in_use,
          count(*) FILTER (WHERE status IN ('EM_DESFAZIMENTO_VISTORIA','BAIXA_VIDA_UTIL_CONTA_TRANSITORIA','PUBLICADO_VITRINE_SISLOG'))::int AS in_disposal,
          count(*) FILTER (WHERE status LIKE 'BAIXADO_%')::int AS written_off
        FROM assets
      `);

      const alertsRes = await client.query<{ alert_level: string; cnt: number }>(
        `SELECT alert_level, count(*)::int AS cnt FROM sla_alerts GROUP BY alert_level`,
      );
      const showcaseRes = await client.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM v_sislog_showcase WHERE status = 'PUBLICADO'`,
      );
      const govQueueRes = await client.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM v_governor_queue`,
      );
      const auditRes = await client.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM audit_logs`,
      );

      return {
        scope: auth.tenantContext.accessScope,
        role: auth.activeRole,
        assets: assetsRes.rows[0] ?? {
          total_assets: 0,
          total_gross: '0.00',
          total_net: '0.00',
          in_use: 0,
          in_disposal: 0,
          written_off: 0,
        },
        slaAlerts: alertsRes.rows,
        activeShowcaseListings: showcaseRes.rows[0]?.cnt ?? 0,
        governorQueueCount: govQueueRes.rows[0]?.cnt ?? 0,
        auditEntriesCount: auditRes.rows[0]?.cnt ?? 0,
      };
    });
  }
}
