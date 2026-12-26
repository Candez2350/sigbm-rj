import { SodViolationError } from '../governance/sod-rules.js';
import { CalendarDeadlineService, STATUTORY_SLAS } from '../shared/deadlines.js';
import type { Money } from '../shared/money.js';
import type { ControlRegime } from './asset-state-machine.js';

/**
 * The 12 statutory ingress modalities (Art. 25, Decreto Estadual RJ nº 49.289/2024).
 */
export const INGRESS_MODALITIES = [
  'COMPRA',
  'CONVENIO',
  'CONTRATO',
  'TRANSFERENCIA',
  'DOACAO',
  'ADJUDICACAO',
  'DACAO_EM_PAGAMENTO',
  'PRODUCAO_PROPRIA_REAPROVEITAMENTO',
  'APREENSAO',
  'PROCRIACAO',
  'PERMUTA',
  'ACHADOS',
] as const;

export type IngressModality = (typeof INGRESS_MODALITIES)[number];

export interface ConsumptionCriteriaInput {
  durabilityAtMostTwoYears: boolean;
  fragility: boolean;
  perishability: boolean;
  incorporability: boolean;
  transformability: boolean;
}

export interface AssetTriageInput {
  modality: IngressModality;
  isNewAcquisition: boolean;
  alreadyIncorporated: boolean;
  consumptionCriteria: ConsumptionCriteriaInput;
  acquisitionValue: Money;
  lowValueThreshold: Money;
  isRelevantToUg: boolean;
  lowValueGestorSeiValidation?: string | null;
  categoryName?: string | null;
  isRentedProperty: boolean;
  isComponentIncorporatedInBuilding?: boolean;
  hasGracePeriod: boolean;
  gracePeriodStartDate?: Date | null;
  gracePeriodEndDate?: Date | null;
  hasCostSheetDoc?: boolean;
}

export interface AssetTriageResult {
  outcome: 'CONSUMO_RECLASSIFICADO' | 'RELACAO_CARGA_SIMPLIFICADA' | 'CONTROLE_SEPARADO_CARENCIA' | 'INCORPORACAO_PATRIMONIAL';
  controlRegime: ControlRegime | null;
  requiresReevaluationBeforeIncorporation: boolean;
  reasons: string[];
}

const RENTED_PROPERTY_MANDATORY_KEYWORDS = ['divisória', 'divisoria', 'cortina', 'persiana'];

/**
 * Mandatory normative triage wizard (Arts. 2º, 3º, 25, 27, 44 §único, 45 §único).
 */
export function evaluateAssetTriage(input: AssetTriageInput): AssetTriageResult {
  const reasons: string[] = [];

  // Art. 25 VIII: cost sheet mandatory for own production / reuse
  if (input.modality === 'PRODUCAO_PROPRIA_REAPROVEITAMENTO' && !input.hasCostSheetDoc) {
    throw new SodViolationError(
      'COST_SHEET_REQUIRED',
      'Ingresso por Produção Própria/Reaproveitamento exige planilha de custos anexada (Art. 25).',
    );
  }

  // Art. 2º: 5 criteria of consumable material. If >= 1 true, block permanent asset incorporation.
  const c = input.consumptionCriteria;
  const triggeredCriteria: string[] = [];
  if (c.durabilityAtMostTwoYears) triggeredCriteria.push('durabilidade <= 2 anos');
  if (c.fragility) triggeredCriteria.push('fragilidade');
  if (c.perishability) triggeredCriteria.push('perecibilidade');
  if (c.incorporability) triggeredCriteria.push('incorporabilidade');
  if (c.transformability) triggeredCriteria.push('transformabilidade');

  if (triggeredCriteria.length >= 1) {
    return {
      outcome: 'CONSUMO_RECLASSIFICADO',
      controlRegime: null,
      requiresReevaluationBeforeIncorporation: false,
      reasons: [
        `Material reclassificado para consumo conforme Art. 2º (critério(s): ${triggeredCriteria.join(', ')}). Incorporação patrimonial bloqueada.`,
      ],
    };
  }

  // Art. 27: Convention / contract grace period
  if (input.hasGracePeriod && (input.modality === 'CONVENIO' || input.modality === 'CONTRATO')) {
    let requiresReeval = false;
    if (input.gracePeriodStartDate && input.gracePeriodEndDate) {
      const days = CalendarDeadlineService.diffInCalendarDays(
        input.gracePeriodStartDate,
        input.gracePeriodEndDate,
      );
      if (days > STATUTORY_SLAS.CONVENTION_GRACE_REEVALUATION_DAYS) {
        requiresReeval = true;
        reasons.push('Carência superior a 1 ano: exige reavaliação antes da incorporação (Art. 27).');
      }
    }
    return {
      outcome: 'CONTROLE_SEPARADO_CARENCIA',
      controlRegime: 'CARENCIA_CONVENIO',
      requiresReevaluationBeforeIncorporation: requiresReeval,
      reasons: [...reasons, 'Mantido em controle separado durante período de carência (Art. 27).'],
    };
  }

  // Art. 44 §único: Components incorporated into buildings (elevators, HVAC, hydrants)
  if (input.isComponentIncorporatedInBuilding) {
    return {
      outcome: 'INCORPORACAO_PATRIMONIAL',
      controlRegime: 'INCORPORADO_IMOVEL_COMPONENTE',
      requiresReevaluationBeforeIncorporation: false,
      reasons: ['Incorporação individualizada para depreciação separada por componente (Art. 44 §único).'],
    };
  }

  // Art. 45 §único: Divisórias, cortinas, persianas in rented properties require mandatory incorporation
  const normalizedCategory = (input.categoryName ?? '').toLowerCase();
  const isRentedMandatoryItem =
    input.isRentedProperty &&
    RENTED_PROPERTY_MANDATORY_KEYWORDS.some((kw) => normalizedCategory.includes(kw));

  if (isRentedMandatoryItem) {
    return {
      outcome: 'INCORPORACAO_PATRIMONIAL',
      controlRegime: 'PATRIMONIAL_INDIVIDUAL',
      requiresReevaluationBeforeIncorporation: false,
      reasons: [
        'Incorporação patrimonial obrigatória: item de imóvel alugado (divisória/cortina/persiana) — vedada dispensa por Relação-Carga (Art. 45 §único).',
      ],
    };
  }

  // Art. 3º: Low monetary value rule (only new acquisitions, not already incorporated, not relevant to UG)
  const qualifiesLowValue =
    input.isNewAcquisition &&
    !input.alreadyIncorporated &&
    !input.isRelevantToUg &&
    input.acquisitionValue.lessThanOrEqual(input.lowValueThreshold);

  if (qualifiesLowValue) {
    if (!input.lowValueGestorSeiValidation || input.lowValueGestorSeiValidation.trim().length === 0) {
      throw new SodViolationError(
        'LOW_VALUE_SEI_VALIDATION_REQUIRED',
        'Dispensa por baixo valor monetário exige validação formal vinculada ao SEI-RJ pelo Gestor de Bens Móveis (Art. 3º).',
      );
    }
    return {
      outcome: 'RELACAO_CARGA_SIMPLIFICADA',
      controlRegime: 'RELACAO_CARGA_SIMPLIFICADA',
      requiresReevaluationBeforeIncorporation: false,
      reasons: [
        `Controle por Relação-Carga Simplificada (Art. 3º / DL 1.598/1977) validado no SEI-RJ ${input.lowValueGestorSeiValidation}.`,
      ],
    };
  }

  return {
    outcome: 'INCORPORACAO_PATRIMONIAL',
    controlRegime: 'PATRIMONIAL_INDIVIDUAL',
    requiresReevaluationBeforeIncorporation: false,
    reasons: ['Apto para incorporação patrimonial individualizada e tombamento (Arts. 47 e 48).'],
  };
}

/**
 * SoD Rule for Ingress Inspection (Art. 37):
 * High complexity assets cannot be technically accepted solely by the warehouse receiver.
 */
export function assertInspectionSegregation(params: {
  complexity: 'BAIXA' | 'MEDIA' | 'ALTA';
  receiverUserId: string;
  inspectorUserId: string;
  commissionId?: string | null;
}): void {
  if (params.complexity === 'ALTA') {
    if (!params.commissionId && params.receiverUserId === params.inspectorUserId) {
      throw new SodViolationError(
        'SOD_INSPECTION_COMPLEXITY_HIGH',
        'Violação de SoD (Art. 37): para bens de complexidade ALTA, o recebedor físico não pode aprovar sozinho a aceitação técnica. Exige-se técnico habilitado distinto ou comissão especial.',
      );
    }
  }
}
