import type { ConservationState } from '../assets/asset-state-machine.js';
import { SodViolationError } from '../governance/sod-rules.js';
import { CalendarDeadlineService } from '../shared/deadlines.js';

export const INVENTORY_TYPES = [
  'INICIAL',
  'ANUAL',
  'TRANSFERENCIA',
  'EVENTUAL',
  'EXTINCAO',
] as const;

export type InventoryType = (typeof INVENTORY_TYPES)[number];

export const INCIDENT_TYPES = [
  'FURTO',
  'ROUBO',
  'EXTRAVIO',
  'OBITO_SEMOVENTE',
  'DANO_SINISTRO',
] as const;

export type IncidentType = (typeof INCIDENT_TYPES)[number];

/**
 * Conservation State Rule (Art. 20):
 * Prohibits classifying an asset as EXCELENTE when acquired more than 1 year (365 calendar days) ago.
 * Suggests BOM as the maximum valid state.
 */
export function validateConservationState(
  state: ConservationState,
  acquiredAt: Date,
  referenceDate: Date = new Date(),
): { valid: boolean; suggestedState: ConservationState; reason?: string } {
  const ageDays = CalendarDeadlineService.diffInCalendarDays(acquiredAt, referenceDate);
  if (state === 'EXCELENTE' && ageDays > 365) {
    return {
      valid: false,
      suggestedState: 'BOM',
      reason: `Bloqueio Art. 20: bem com mais de 1 ano de aquisição (${ageDays} dias corridos) não pode ser classificado como EXCELENTE. Sugestão: BOM.`,
    };
  }
  return { valid: true, suggestedState: state };
}

export interface InventoryTermMinimumFields {
  inventoryType: InventoryType;
  commissionActNumber: string;
  referenceDate: string;
  totalExpected: number;
  totalLocated: number;
  totalFound: number;
  totalMissing: number;
  totalGrossValue: string;
  totalNetValue: string;
  observations: string;
}

/**
 * Validates the 10 mandatory minimum fields of the Termo de Inventário (Art. 57).
 */
export function assertInventoryTermTenFields(fields: InventoryTermMinimumFields): void {
  const checks: Array<[boolean, string]> = [
    [Boolean(fields.inventoryType), '1. tipo de inventário'],
    [fields.commissionActNumber.trim().length > 0, '2. ato DOERJ da comissão'],
    [fields.referenceDate.trim().length > 0, '3. data de referência'],
    [Number.isInteger(fields.totalExpected) && fields.totalExpected >= 0, '4. total esperados'],
    [Number.isInteger(fields.totalLocated) && fields.totalLocated >= 0, '5. total localizados'],
    [Number.isInteger(fields.totalFound) && fields.totalFound >= 0, '6. total achados'],
    [Number.isInteger(fields.totalMissing) && fields.totalMissing >= 0, '7. total extraviados'],
    [fields.totalGrossValue.trim().length > 0, '8. valor bruto total'],
    [fields.totalNetValue.trim().length > 0, '9. valor líquido total'],
    [fields.observations.trim().length > 0, '10. observações conclusivas'],
  ];

  const missing = checks.filter(([ok]) => !ok).map(([, label]) => label);
  if (missing.length > 0) {
    throw new SodViolationError(
      'INVENTORY_TERM_INCOMPLETE_ART57',
      `Termo de Inventário incompleto (Art. 57). Campo(s) obrigatório(s) ausente(s): ${missing.join(', ')}.`,
    );
  }
}

/**
 * Livestock death requires mandatory veterinary report (Art. 47 §2º / incidente).
 */
export function assertLivestockDeathDocumentation(params: {
  isLivestock: boolean;
  veterinaryReportDocId?: string | null;
}): void {
  if (!params.isLivestock) {
    throw new SodViolationError(
      'NOT_LIVESTOCK_ASSET',
      'Baixa por óbito de semovente só é aplicável a bens marcados como is_livestock = true.',
    );
  }
  if (!params.veterinaryReportDocId) {
    throw new SodViolationError(
      'VETERINARY_REPORT_REQUIRED',
      'Baixa por óbito de semovente exige laudo veterinário obrigatório anexado.',
    );
  }
}

/**
 * Recovered asset rule (Art. 64 §3º III):
 * Recovered item MUST receive a NEW patrimonial_number and link parentAssetId to the previously written-off asset.
 */
export function assertRecoveredAssetLineage(params: {
  previousPatrimonialNumber: string;
  newPatrimonialNumber: string;
  parentAssetId: string | null;
}): void {
  if (!params.parentAssetId) {
    throw new SodViolationError(
      'RECOVERED_PARENT_LINK_REQUIRED',
      'Bem recuperado após furto/roubo/extravio deve vincular parent_asset_id ao registro baixado (Art. 64 §3º III).',
    );
  }
  if (params.previousPatrimonialNumber === params.newPatrimonialNumber) {
    throw new SodViolationError(
      'RECOVERED_CANNOT_REUSE_NUMBER',
      'Proibido reutilizar o número patrimonial antigo para bem recuperado (Arts. 48 e 64 §3º III).',
    );
  }
}
