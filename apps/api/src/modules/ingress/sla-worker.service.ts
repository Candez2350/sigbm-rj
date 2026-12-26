import { Injectable } from '@nestjs/common';
import { appendAuditLog, type DbClient, type TenantDbContext } from '@sigbm/database';
import { CalendarDeadlineService, STATUTORY_SLAS, generateUuidV7 } from '@sigbm/domain';
import { DatabaseService } from '../../common/database.service.js';

export interface SlaEvaluationSummary {
  warehouseAlertsCreated: number;
  uaAcquisitionAlertsCreated: number;
  relocationAwarenessAlertsCreated: number;
  externalTransferAlertsCreated: number;
}

/**
 * Centralized SLA evaluation engine (Art. 97 — calendar days only).
 * Can be invoked by BullMQ cron workers or directly in tests/API triggers.
 */
@Injectable()
export class SlaWorkerService {
  constructor(private readonly db: DatabaseService) {}

  async evaluateUgSlas(
    ctx: TenantDbContext,
    referenceDate: Date = new Date(),
  ): Promise<SlaEvaluationSummary> {
    return this.db.runInTenantContext(ctx, async (client) => {
      let warehouseAlerts = 0;
      let uaAlerts = 0;

      // Art. 38: 90 calendar days in warehouse after receipt without incorporation
      const warehouseRes = await client.query<{
        id: string;
        orgao_id: string;
        ug_id: string;
        ua_id: string | null;
        subunidade_id: string | null;
        received_at: Date;
        description: string;
      }>(
        `SELECT id, orgao_id, ug_id, ua_id, subunidade_id, received_at, description
         FROM asset_entries
         WHERE stage IN ('RECEBIDO','VISTORIADO')`,
      );

      for (const row of warehouseRes.rows) {
        const dueDate = CalendarDeadlineService.addCalendarDays(
          new Date(row.received_at),
          STATUTORY_SLAS.WAREHOUSE_INCORPORATION_DAYS,
        );
        const level = CalendarDeadlineService.classifyAlertLevel(dueDate, referenceDate);
        if (level !== 'OK') {
          const inserted = await this.upsertAlert(client, {
            orgaoId: row.orgao_id,
            ugId: row.ug_id,
            uaId: row.ua_id,
            subunidadeId: row.subunidade_id,
            alertType: 'WAREHOUSE_90D_ART38',
            entityType: 'asset_entries',
            entityId: row.id,
            dueDate,
            alertLevel: level,
            message: `Pendência de incorporação (${level}) para "${row.description}" — prazo Art. 38: 90 dias corridos.`,
          });
          if (inserted) warehouseAlerts++;
        }
      }

      // Art. 41: 30 calendar days notice for acquisitions made by UA/Subunidade
      const uaRes = await client.query<{
        id: string;
        orgao_id: string;
        ug_id: string;
        ua_id: string | null;
        subunidade_id: string | null;
        received_at: Date;
        description: string;
      }>(
        `SELECT id, orgao_id, ug_id, ua_id, subunidade_id, received_at, description
         FROM asset_entries
         WHERE acquired_by_unit_id IS NOT NULL AND acquired_by_unit_id <> ug_id`,
      );

      for (const row of uaRes.rows) {
        const dueDate = CalendarDeadlineService.addCalendarDays(
          new Date(row.received_at),
          STATUTORY_SLAS.UA_ACQUISITION_NOTICE_DAYS,
        );
        const level = CalendarDeadlineService.classifyAlertLevel(dueDate, referenceDate);
        if (level !== 'OK') {
          const inserted = await this.upsertAlert(client, {
            orgaoId: row.orgao_id,
            ugId: row.ug_id,
            uaId: row.ua_id,
            subunidadeId: row.subunidade_id,
            alertType: 'UA_ACQUISITION_30D_ART41',
            entityType: 'asset_entries',
            entityId: row.id,
            dueDate,
            alertLevel: level,
            message: `Notificação obrigatória ao Gestor (${level}) por aquisição de UA/Subunidade — prazo Art. 41: 30 dias corridos.`,
          });
          if (inserted) uaAlerts++;
        }
      }

      if (warehouseAlerts + uaAlerts > 0) {
        await appendAuditLog(client, ctx, {
          action: 'SLA_ALERTS_GENERATED',
          entityType: 'sla_alerts',
          entityId: ctx.ugId ?? ctx.userId,
          afterJson: { warehouseAlerts, uaAlerts, referenceDate: referenceDate.toISOString() },
        });
      }

      return {
        warehouseAlertsCreated: warehouseAlerts,
        uaAcquisitionAlertsCreated: uaAlerts,
        relocationAwarenessAlertsCreated: 0,
        externalTransferAlertsCreated: 0,
      };
    });
  }

  private async upsertAlert(
    client: DbClient,
    params: {
      orgaoId: string;
      ugId: string;
      uaId: string | null;
      subunidadeId: string | null;
      alertType: string;
      entityType: string;
      entityId: string;
      dueDate: Date;
      alertLevel: string;
      message: string;
    },
  ): Promise<boolean> {
    const res = await client.query(
      `INSERT INTO sla_alerts (
        id, orgao_id, ug_id, ua_id, subunidade_id, alert_type, entity_type, entity_id,
        due_date, alert_level, message
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT (alert_type, entity_id, alert_level) DO NOTHING`,
      [
        generateUuidV7(),
        params.orgaoId,
        params.ugId,
        params.uaId,
        params.subunidadeId,
        params.alertType,
        params.entityType,
        params.entityId,
        params.dueDate.toISOString().slice(0, 10),
        params.alertLevel,
        params.message,
      ],
    );
    return (res.rowCount ?? 0) > 0;
  }
}
