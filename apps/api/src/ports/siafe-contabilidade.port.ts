export type SiafeEventType =
  | 'MOVIMENTACAO_MENSAL'
  | 'DEPRECIACAO_MENSAL'
  | 'CONTABIL_BAIXA_VIDA_UTIL'
  | 'CONTABIL_BAIXA_DEFINITIVA'
  | 'REVERSAO_CONTA_TRANSITORIA';

export interface SiafeExportBatch {
  batchId: string;
  eventType: SiafeEventType;
  ugId: string;
  totalAmount: string;
  referencePeriod: string;
  exportedAt: string;
}

/**
 * Hexagonal Port for SIAFE-Rio / Órgão Central de Contabilidade.
 */
export interface SiafeContabilidadePort {
  exportEventBatch(params: {
    eventType: SiafeEventType;
    ugId: string;
    totalAmount: string;
    referencePeriod: string;
    payload: unknown;
  }): Promise<SiafeExportBatch>;
  importAccountingBalance(ugId: string, referencePeriod: string, fallbackNetTotal: string): Promise<{
    ugId: string;
    referencePeriod: string;
    netBalance: string;
  }>;
}

export const SIAFE_PORT = Symbol('SIAFE_PORT');
