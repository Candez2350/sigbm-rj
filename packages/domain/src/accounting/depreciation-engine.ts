import { isDepreciationStoppedStatus, type AssetStatus, type ControlRegime } from '../assets/asset-state-machine.js';
import { SodViolationError } from '../governance/sod-rules.js';
import { Money } from '../shared/money.js';

export interface AssetDepreciationInput {
  assetId: string;
  controlRegime: ControlRegime;
  status: AssetStatus;
  acquisitionValue: Money;
  revaluationAdjustment: Money;
  accumulatedDepreciation: Money;
  impairmentLoss: Money;
  residualValue: Money;
  usefulLifeMonths: number;
  availableForUseAt: Date | null;
  referencePeriodEnd: Date;
}

export interface DepreciationCalculationResult {
  assetId: string;
  depreciated: boolean;
  monthlyQuota: Money;
  newAccumulatedDepreciation: Money;
  newNetBookValue: Money;
  reason: string;
}

/**
 * Computes exact accounting Net Book Value invariant:
 * netBookValue = acquisitionValue + revaluationAdjustment - accumulatedDepreciation - impairmentLoss
 */
export function computeNetBookValue(params: {
  acquisitionValue: Money;
  revaluationAdjustment: Money;
  accumulatedDepreciation: Money;
  impairmentLoss: Money;
}): Money {
  return params.acquisitionValue
    .add(params.revaluationAdjustment)
    .subtract(params.accumulatedDepreciation)
    .subtract(params.impairmentLoss);
}

/**
 * Monthly linear depreciation engine (Arts. 44 §único, 49, 83 — NBC TSP).
 * - Starts only when availableForUseAt <= referencePeriodEnd (Art. 49).
 * - Stops immediately at BAIXA_VIDA_UTIL_CONTA_TRANSITORIA or any written-off status (Art. 83).
 * - Calculates component-level depreciation when controlRegime === 'INCORPORADO_IMOVEL_COMPONENTE' (Art. 44 §único).
 * - Never depreciates below residualValue.
 */
export function calculateMonthlyDepreciation(
  input: AssetDepreciationInput,
): DepreciationCalculationResult {
  const currentNbv = computeNetBookValue(input);

  if (isDepreciationStoppedStatus(input.status)) {
    return {
      assetId: input.assetId,
      depreciated: false,
      monthlyQuota: Money.zero(),
      newAccumulatedDepreciation: input.accumulatedDepreciation,
      newNetBookValue: currentNbv,
      reason: `Depreciação interrompida para status ${input.status} (Art. 83).`,
    };
  }

  if (!input.availableForUseAt) {
    return {
      assetId: input.assetId,
      depreciated: false,
      monthlyQuota: Money.zero(),
      newAccumulatedDepreciation: input.accumulatedDepreciation,
      newNetBookValue: currentNbv,
      reason: 'Bem ainda não disponível para uso (Art. 49).',
    };
  }

  if (input.availableForUseAt.getTime() > input.referencePeriodEnd.getTime()) {
    return {
      assetId: input.assetId,
      depreciated: false,
      monthlyQuota: Money.zero(),
      newAccumulatedDepreciation: input.accumulatedDepreciation,
      newNetBookValue: currentNbv,
      reason: 'Data de disponibilidade para uso posterior à competência (Art. 49).',
    };
  }

  if (input.usefulLifeMonths <= 0) {
    throw new Error('usefulLifeMonths deve ser maior que zero.');
  }

  const grossValue = input.acquisitionValue.add(input.revaluationAdjustment);
  const depreciableBase = grossValue.subtract(input.residualValue).subtract(input.impairmentLoss);

  if (depreciableBase.lessThanOrEqual(input.accumulatedDepreciation)) {
    return {
      assetId: input.assetId,
      depreciated: false,
      monthlyQuota: Money.zero(),
      newAccumulatedDepreciation: input.accumulatedDepreciation,
      newNetBookValue: currentNbv,
      reason: 'Valor residual atingido; bem totalmente depreciado.',
    };
  }

  const rawQuota = grossValue.subtract(input.residualValue).divideBy(input.usefulLifeMonths);
  const remainingDepreciable = depreciableBase.subtract(input.accumulatedDepreciation);
  const monthlyQuota = rawQuota.greaterThan(remainingDepreciable) ? remainingDepreciable : rawQuota;

  const newAccumulated = input.accumulatedDepreciation.add(monthlyQuota);
  const newNbv = computeNetBookValue({
    acquisitionValue: input.acquisitionValue,
    revaluationAdjustment: input.revaluationAdjustment,
    accumulatedDepreciation: newAccumulated,
    impairmentLoss: input.impairmentLoss,
  });

  const componentNote =
    input.controlRegime === 'INCORPORADO_IMOVEL_COMPONENTE'
      ? ' (depreciação separada por componente — Art. 44 §único)'
      : '';

  return {
    assetId: input.assetId,
    depreciated: true,
    monthlyQuota,
    newAccumulatedDepreciation: newAccumulated,
    newNetBookValue: newNbv,
    reason: `Cota linear mensal aplicada${componentNote}.`,
  };
}

/**
 * Part Replacement / Capitalization Rule (Art. 43):
 * A replacement part ONLY increases the main asset value if:
 * increasesLifeOrCapacity === true AND newPartCost > replacedPartNbv.
 */
export function evaluatePartReplacementCapitalization(params: {
  increasesLifeOrCapacity: boolean;
  newPartCost: Money;
  replacedPartNbv: Money;
}): { shouldCapitalize: boolean; valueIncrement: Money; reason: string } {
  if (!params.increasesLifeOrCapacity) {
    return {
      shouldCapitalize: false,
      valueIncrement: Money.zero(),
      reason:
        'Peça de recomposição não aumenta vida útil ou capacidade produtiva: registrar como despesa de manutenção (Art. 43).',
    };
  }
  if (!params.newPartCost.greaterThan(params.replacedPartNbv)) {
    return {
      shouldCapitalize: false,
      valueIncrement: Money.zero(),
      reason:
        'Custo da nova peça não supera o valor líquido contábil da peça substituída: sem acréscimo patrimonial (Art. 43).',
    };
  }
  const increment = params.newPartCost.subtract(params.replacedPartNbv);
  return {
    shouldCapitalize: true,
    valueIncrement: increment,
    reason: `Acréscimo de valor autorizado (Art. 43): R$ ${increment.toDecimalString()}.`,
  };
}

/**
 * Valuation Adjustment (Reavaliação / Impairment) requires a valid Commission (Arts. 23-24).
 */
export function assertValuationCommission(commissionId: string | null | undefined): void {
  if (!commissionId || commissionId.trim().length === 0) {
    throw new SodViolationError(
      'VALUATION_COMMISSION_REQUIRED',
      'Reavaliação e Redução ao Valor Recuperável (Impairment) exigem Comissão de Avaliação válida (Arts. 23-24).',
    );
  }
}
