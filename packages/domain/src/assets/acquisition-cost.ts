import type { Money } from '../shared/money.js';

export interface AcquisitionCostInput {
  purchasePrice: Money;
  nonRecoverableTaxes: Money;
  discounts: Money;
  directSetupCosts: Money;
  dismantlingObligationCost: Money;
}

/**
 * Computes acquisition value according to Art. 42, Decreto Estadual RJ nº 49.289/2024:
 * purchasePrice + nonRecoverableTaxes - discounts + directSetupCosts + dismantlingObligationCost
 */
export function calculateAcquisitionValue(input: AcquisitionCostInput): Money {
  const total = input.purchasePrice
    .add(input.nonRecoverableTaxes)
    .subtract(input.discounts)
    .add(input.directSetupCosts)
    .add(input.dismantlingObligationCost);

  if (total.isNegative()) {
    throw new Error('O valor de aquisição calculado (Art. 42) não pode ser negativo.');
  }
  return total;
}
