import { describe, expect, it } from 'vitest';
import {
  Money,
  SodViolationError,
  assertAssetTransition,
  assertInspectionSegregation,
  calculateAcquisitionValue,
  evaluateAssetTriage,
  validateUploadMagicBytes,
} from './index.js';

const NO_CONSUMPTION = {
  durabilityAtMostTwoYears: false,
  fragility: false,
  perishability: false,
  incorporability: false,
  transformability: false,
};

describe('Phase 2 — Ingress, Triage & Acquisition Cost', () => {
  it('reclassifies as consumo when any of the 5 Art. 2º criteria is true', () => {
    const result = evaluateAssetTriage({
      modality: 'COMPRA',
      isNewAcquisition: true,
      alreadyIncorporated: false,
      consumptionCriteria: { ...NO_CONSUMPTION, fragility: true },
      acquisitionValue: Money.fromDecimal('5000.00'),
      lowValueThreshold: Money.fromDecimal('1200.00'),
      isRelevantToUg: true,
      isRentedProperty: false,
      hasGracePeriod: false,
    });
    expect(result.outcome).toBe('CONSUMO_RECLASSIFICADO');
    expect(result.controlRegime).toBeNull();
  });

  it('requires SEI-RJ validation for low value (Art. 3º) and allows Relação-Carga when valid', () => {
    expect(() =>
      evaluateAssetTriage({
        modality: 'COMPRA',
        isNewAcquisition: true,
        alreadyIncorporated: false,
        consumptionCriteria: NO_CONSUMPTION,
        acquisitionValue: Money.fromDecimal('800.00'),
        lowValueThreshold: Money.fromDecimal('1200.00'),
        isRelevantToUg: false,
        isRentedProperty: false,
        hasGracePeriod: false,
      }),
    ).toThrowError(SodViolationError);

    const ok = evaluateAssetTriage({
      modality: 'COMPRA',
      isNewAcquisition: true,
      alreadyIncorporated: false,
      consumptionCriteria: NO_CONSUMPTION,
      acquisitionValue: Money.fromDecimal('800.00'),
      lowValueThreshold: Money.fromDecimal('1200.00'),
      isRelevantToUg: false,
      lowValueGestorSeiValidation: 'SEI-120100/000123/2026',
      isRentedProperty: false,
      hasGracePeriod: false,
    });
    expect(ok.outcome).toBe('RELACAO_CARGA_SIMPLIFICADA');
  });

  it('forces incorporation for divisórias/cortinas/persianas in rented properties (Art. 45 §único)', () => {
    const res = evaluateAssetTriage({
      modality: 'COMPRA',
      isNewAcquisition: true,
      alreadyIncorporated: false,
      consumptionCriteria: NO_CONSUMPTION,
      acquisitionValue: Money.fromDecimal('600.00'),
      lowValueThreshold: Money.fromDecimal('1200.00'),
      isRelevantToUg: false,
      lowValueGestorSeiValidation: 'SEI-999',
      categoryName: 'Persiana horizontal',
      isRentedProperty: true,
      hasGracePeriod: false,
    });
    expect(res.outcome).toBe('INCORPORACAO_PATRIMONIAL');
    expect(res.controlRegime).toBe('PATRIMONIAL_INDIVIDUAL');
  });

  it('flags reevaluation when convention grace period exceeds 1 year (Art. 27)', () => {
    const res = evaluateAssetTriage({
      modality: 'CONVENIO',
      isNewAcquisition: true,
      alreadyIncorporated: false,
      consumptionCriteria: NO_CONSUMPTION,
      acquisitionValue: Money.fromDecimal('50000.00'),
      lowValueThreshold: Money.fromDecimal('1200.00'),
      isRelevantToUg: true,
      isRentedProperty: false,
      hasGracePeriod: true,
      gracePeriodStartDate: new Date('2025-01-01T00:00:00Z'),
      gracePeriodEndDate: new Date('2026-06-01T00:00:00Z'),
    });
    expect(res.outcome).toBe('CONTROLE_SEPARADO_CARENCIA');
    expect(res.requiresReevaluationBeforeIncorporation).toBe(true);
  });

  it('requires cost sheet doc for PRODUCAO_PROPRIA_REAPROVEITAMENTO (Art. 25)', () => {
    expect(() =>
      evaluateAssetTriage({
        modality: 'PRODUCAO_PROPRIA_REAPROVEITAMENTO',
        isNewAcquisition: true,
        alreadyIncorporated: false,
        consumptionCriteria: NO_CONSUMPTION,
        acquisitionValue: Money.fromDecimal('2000.00'),
        lowValueThreshold: Money.fromDecimal('1200.00'),
        isRelevantToUg: true,
        isRentedProperty: false,
        hasGracePeriod: false,
        hasCostSheetDoc: false,
      }),
    ).toThrowError(/planilha de custos/);
  });

  it('calculates Art. 42 acquisition cost accurately', () => {
    const total = calculateAcquisitionValue({
      purchasePrice: Money.fromDecimal('10000.00'),
      nonRecoverableTaxes: Money.fromDecimal('1200.50'),
      discounts: Money.fromDecimal('500.25'),
      directSetupCosts: Money.fromDecimal('800.00'),
      dismantlingObligationCost: Money.fromDecimal('300.00'),
    });
    expect(total.toDecimalString()).toBe('11800.25');
  });

  it('blocks distribution before incorporation/identification (Art. 48 §3º)', () => {
    expect(() =>
      assertAssetTransition('INCORPORADO_ARMAZENADO', 'EM_USO', {
        patrimonialNumber: null,
        isIdentified: false,
      }),
    ).toThrowError(/Art. 48 §3º/);

    expect(() =>
      assertAssetTransition('INCORPORADO_ARMAZENADO', 'EM_USO', {
        patrimonialNumber: 'UG-120100-000001',
        isIdentified: true,
      }),
    ).not.toThrow();
  });

  it('blocks self-inspection for high complexity assets (Art. 37)', () => {
    expect(() =>
      assertInspectionSegregation({
        complexity: 'ALTA',
        receiverUserId: 'u1',
        inspectorUserId: 'u1',
        commissionId: null,
      }),
    ).toThrowError(/Art. 37/);

    expect(() =>
      assertInspectionSegregation({
        complexity: 'ALTA',
        receiverUserId: 'u1',
        inspectorUserId: 'u2',
        commissionId: null,
      }),
    ).not.toThrow();
  });

  it('validates upload magic bytes for PDF and rejects spoofed executables', () => {
    const validPdf = Buffer.from('%PDF-1.7\n1 0 obj', 'ascii');
    expect(validateUploadMagicBytes(validPdf, 'application/pdf').valid).toBe(true);

    const fakePdf = Buffer.from('MZ\x90\x00fake-exe', 'binary');
    expect(validateUploadMagicBytes(fakePdf, 'application/pdf').valid).toBe(false);
  });
});
