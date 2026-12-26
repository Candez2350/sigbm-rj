import { Injectable } from '@nestjs/common';
import { generateUuidV7 } from '@sigbm/domain';
import type {
  SiafeContabilidadePort,
  SiafeEventType,
  SiafeExportBatch,
} from '../ports/siafe-contabilidade.port.js';

@Injectable()
export class MockSiafeAdapter implements SiafeContabilidadePort {
  private readonly batches: SiafeExportBatch[] = [];

  async exportEventBatch(params: {
    eventType: SiafeEventType;
    ugId: string;
    totalAmount: string;
    referencePeriod: string;
    payload: unknown;
  }): Promise<SiafeExportBatch> {
    const batch: SiafeExportBatch = {
      batchId: `SIAFE-${generateUuidV7().slice(0, 8).toUpperCase()}`,
      eventType: params.eventType,
      ugId: params.ugId,
      totalAmount: params.totalAmount,
      referencePeriod: params.referencePeriod,
      exportedAt: new Date().toISOString(),
    };
    this.batches.push(batch);
    return batch;
  }

  async importAccountingBalance(
    ugId: string,
    referencePeriod: string,
    fallbackNetTotal: string,
  ): Promise<{ ugId: string; referencePeriod: string; netBalance: string }> {
    return { ugId, referencePeriod, netBalance: fallbackNetTotal };
  }
}
