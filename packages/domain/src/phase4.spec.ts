import { describe, expect, it } from 'vitest';
import {
  SodViolationError,
  assertInventoryTermTenFields,
  assertLivestockDeathDocumentation,
  assertRecoveredAssetLineage,
  validateConservationState,
} from './index.js';

describe('Phase 4 — Inventory & Incidents Domain Rules', () => {
  it('blocks EXCELENTE conservation state for assets older than 1 year (Art. 20)', () => {
    const oldAsset = validateConservationState(
      'EXCELENTE',
      new Date('2024-01-01T00:00:00Z'),
      new Date('2026-06-01T00:00:00Z'),
    );
    expect(oldAsset.valid).toBe(false);
    expect(oldAsset.suggestedState).toBe('BOM');

    const newAsset = validateConservationState(
      'EXCELENTE',
      new Date('2026-01-01T00:00:00Z'),
      new Date('2026-06-01T00:00:00Z'),
    );
    expect(newAsset.valid).toBe(true);
  });

  it('validates the 10 mandatory minimum fields of Termo de Inventário (Art. 57)', () => {
    expect(() =>
      assertInventoryTermTenFields({
        inventoryType: 'ANUAL',
        commissionActNumber: 'DOERJ-2026-016',
        referenceDate: '2026-12-31',
        totalExpected: 50,
        totalLocated: 48,
        totalFound: 1,
        totalMissing: 2,
        totalGrossValue: '100000.00',
        totalNetValue: '80000.00',
        observations: 'Consolidado pela UG.',
      }),
    ).not.toThrow();

    expect(() =>
      assertInventoryTermTenFields({
        inventoryType: 'ANUAL',
        commissionActNumber: '',
        referenceDate: '2026-12-31',
        totalExpected: 50,
        totalLocated: 48,
        totalFound: 1,
        totalMissing: 2,
        totalGrossValue: '100000.00',
        totalNetValue: '80000.00',
        observations: '',
      }),
    ).toThrowError(SodViolationError);
  });

  it('requires veterinary report for livestock death and new number for recovered assets', () => {
    expect(() =>
      assertLivestockDeathDocumentation({ isLivestock: true, veterinaryReportDocId: null }),
    ).toThrowError(/veterinário/);

    expect(() =>
      assertRecoveredAssetLineage({
        previousPatrimonialNumber: 'UG-0001',
        newPatrimonialNumber: 'UG-0001',
        parentAssetId: '01950000-0000-7000-8000-000000000001',
      }),
    ).toThrowError(/reutilizar/);

    expect(() =>
      assertRecoveredAssetLineage({
        previousPatrimonialNumber: 'UG-0001',
        newPatrimonialNumber: 'UG-0099',
        parentAssetId: '01950000-0000-7000-8000-000000000001',
      }),
    ).not.toThrow();
  });
});
