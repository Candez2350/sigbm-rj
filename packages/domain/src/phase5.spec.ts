import { describe, expect, it } from 'vitest';
import {
  Money,
  SodViolationError,
  assertValuationCommission,
  calculateMonthlyDepreciation,
  computeNetBookValue,
  evaluatePartReplacementCapitalization,
} from './index.js';

describe('Phase 5 — Accounting, Depreciation & Valuation Engine', () => {
  it('calculates linear monthly depreciation and preserves accounting invariant', () => {
    const res = calculateMonthlyDepreciation({
      assetId: 'a1',
      controlRegime: 'PATRIMONIAL_INDIVIDUAL',
      status: 'EM_USO',
      acquisitionValue: Money.fromDecimal('12000.00'),
      revaluationAdjustment: Money.zero(),
      accumulatedDepreciation: Money.fromDecimal('1000.00'),
      impairmentLoss: Money.fromDecimal('500.00'),
      residualValue: Money.fromDecimal('1200.00'),
      usefulLifeMonths: 108,
      availableForUseAt: new Date('2026-01-10T00:00:00Z'),
      referencePeriodEnd: new Date('2026-12-31T00:00:00Z'),
    });

    expect(res.depreciated).toBe(true);
    expect(res.monthlyQuota.toDecimalString()).toBe('100.00');
    expect(res.newAccumulatedDepreciation.toDecimalString()).toBe('1100.00');
    const check = computeNetBookValue({
      acquisitionValue: Money.fromDecimal('12000.00'),
      revaluationAdjustment: Money.zero(),
      accumulatedDepreciation: res.newAccumulatedDepreciation,
      impairmentLoss: Money.fromDecimal('500.00'),
    });
    expect(res.newNetBookValue.toDecimalString()).toBe(check.toDecimalString());
    expect(res.newNetBookValue.toDecimalString()).toBe('10400.00');
  });

  it('stops depreciation immediately on BAIXA_VIDA_UTIL_CONTA_TRANSITORIA (Art. 83)', () => {
    const res = calculateMonthlyDepreciation({
      assetId: 'a2',
      controlRegime: 'PATRIMONIAL_INDIVIDUAL',
      status: 'BAIXA_VIDA_UTIL_CONTA_TRANSITORIA',
      acquisitionValue: Money.fromDecimal('10000.00'),
      revaluationAdjustment: Money.zero(),
      accumulatedDepreciation: Money.fromDecimal('2000.00'),
      impairmentLoss: Money.zero(),
      residualValue: Money.fromDecimal('1000.00'),
      usefulLifeMonths: 90,
      availableForUseAt: new Date('2025-01-01T00:00:00Z'),
      referencePeriodEnd: new Date('2026-12-31T00:00:00Z'),
    });
    expect(res.depreciated).toBe(false);
    expect(res.monthlyQuota.isZero()).toBe(true);
  });

  it('enforces Art. 44 §único component depreciation note and Art. 49 start date', () => {
    const notReady = calculateMonthlyDepreciation({
      assetId: 'a3',
      controlRegime: 'INCORPORADO_IMOVEL_COMPONENTE',
      status: 'INCORPORADO_ARMAZENADO',
      acquisitionValue: Money.fromDecimal('50000.00'),
      revaluationAdjustment: Money.zero(),
      accumulatedDepreciation: Money.zero(),
      impairmentLoss: Money.zero(),
      residualValue: Money.fromDecimal('5000.00'),
      usefulLifeMonths: 180,
      availableForUseAt: null,
      referencePeriodEnd: new Date('2026-12-31T00:00:00Z'),
    });
    expect(notReady.depreciated).toBe(false);

    const ready = calculateMonthlyDepreciation({
      assetId: 'a3',
      controlRegime: 'INCORPORADO_IMOVEL_COMPONENTE',
      status: 'EM_USO',
      acquisitionValue: Money.fromDecimal('50000.00'),
      revaluationAdjustment: Money.zero(),
      accumulatedDepreciation: Money.zero(),
      impairmentLoss: Money.zero(),
      residualValue: Money.fromDecimal('5000.00'),
      usefulLifeMonths: 180,
      availableForUseAt: new Date('2026-01-01T00:00:00Z'),
      referencePeriodEnd: new Date('2026-01-31T00:00:00Z'),
    });
    expect(ready.depreciated).toBe(true);
    expect(ready.monthlyQuota.toDecimalString()).toBe('250.00');
    expect(ready.reason).toContain('componente');
  });

  it('enforces Art. 43 part replacement capitalization rule', () => {
    expect(
      evaluatePartReplacementCapitalization({
        increasesLifeOrCapacity: false,
        newPartCost: Money.fromDecimal('5000.00'),
        replacedPartNbv: Money.fromDecimal('1000.00'),
      }).shouldCapitalize,
    ).toBe(false);

    expect(
      evaluatePartReplacementCapitalization({
        increasesLifeOrCapacity: true,
        newPartCost: Money.fromDecimal('900.00'),
        replacedPartNbv: Money.fromDecimal('1000.00'),
      }).shouldCapitalize,
    ).toBe(false);

    const ok = evaluatePartReplacementCapitalization({
      increasesLifeOrCapacity: true,
      newPartCost: Money.fromDecimal('3500.00'),
      replacedPartNbv: Money.fromDecimal('1000.00'),
    });
    expect(ok.shouldCapitalize).toBe(true);
    expect(ok.valueIncrement.toDecimalString()).toBe('2500.00');
  });

  it('requires evaluation commission for revaluation/impairment (Arts. 23-24)', () => {
    expect(() => assertValuationCommission(null)).toThrowError(SodViolationError);
    expect(() => assertValuationCommission('comm-id')).not.toThrow();
  });
});
