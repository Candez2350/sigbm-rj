import { describe, expect, it } from 'vitest';
import {
  Money,
  SodViolationError,
  assertAuthorizationAuthority,
  assertCessionDurationWithinUsefulLife,
  assertDiscardChecklist,
  assertElectionYearDonationAllowed,
  assertFourDistinctDisposalSignatures,
  assertPrivateAssetExitDualConsent,
  assertPublicExchangeOnly,
  assertShowcaseMinimumDuration,
  classifyInservibleBy50PercentRule,
  isTransitoryAccountExpired,
  requiresGovernorApproval,
} from './index.js';

describe('Phase 6 — Disposal, Showcase, Governor Authority & External Movements', () => {
  it('applies the 50% inservibility rule (Art. 21)', () => {
    expect(
      classifyInservibleBy50PercentRule({
        estimatedMarketValue: Money.fromDecimal('1000.00'),
        recoveryQuote: Money.fromDecimal('500.01'),
      }),
    ).toBe('IRRECUPERAVEL');

    expect(
      classifyInservibleBy50PercentRule({
        estimatedMarketValue: Money.fromDecimal('1000.00'),
        recoveryQuote: Money.fromDecimal('500.00'),
      }),
    ).toBe('RECUPERAVEL');
  });

  it('enforces 4 distinct signatures Maker-Checker in disposal', () => {
    expect(() =>
      assertFourDistinctDisposalSignatures({
        initiatedByUserId: 'gestor',
        commissionMemberIds: ['m1', 'm2', 'm3'],
        authorizedByUserId: 'gestor',
        accountedByUserId: 'contador',
      }),
    ).toThrowError(SodViolationError);

    expect(() =>
      assertFourDistinctDisposalSignatures({
        initiatedByUserId: 'gestor',
        commissionMemberIds: ['m1', 'm2', 'gestor'],
        authorizedByUserId: 'titular',
        accountedByUserId: 'contador',
      }),
    ).toThrowError(SodViolationError);

    expect(() =>
      assertFourDistinctDisposalSignatures({
        initiatedByUserId: 'gestor',
        commissionMemberIds: ['m1', 'm2', 'm3'],
        authorizedByUserId: 'titular',
        accountedByUserId: 'contador',
      }),
    ).not.toThrow();
  });

  it('routes cultural donation, other Powers and Usage Permission exclusively to GOVERNADOR', () => {
    expect(requiresGovernorApproval({ destination: 'DOACAO_OUTRO_PODER_ENTE' })).toBe(true);
    expect(requiresGovernorApproval({ isCulturalAsset: true, destination: 'DOACAO_EXTERNA_SOCIAL' })).toBe(true);
    expect(requiresGovernorApproval({ isUsagePermission: true })).toBe(true);

    expect(() =>
      assertAuthorizationAuthority({ actorRole: 'TITULAR_UG', requiresGovernor: true }),
    ).toThrowError(/Governador/);
    expect(() =>
      assertAuthorizationAuthority({ actorRole: 'GOVERNADOR', requiresGovernor: true }),
    ).not.toThrow();
  });

  it('blocks external donation in election year without legal opinion (Art. 73 §3º)', () => {
    expect(() =>
      assertElectionYearDonationAllowed({
        destination: 'DOACAO_EXTERNA_SOCIAL',
        referenceYear: 2026,
        electionYears: [2026, 2028],
        electionLegalOpinionDocId: null,
      }),
    ).toThrowError(/eleitoral/);

    expect(() =>
      assertElectionYearDonationAllowed({
        destination: 'DOACAO_EXTERNA_SOCIAL',
        referenceYear: 2026,
        electionYears: [2026, 2028],
        electionLegalOpinionDocId: 'doc-opinion',
      }),
    ).not.toThrow();
  });

  it('enforces 30-day Sislog Showcase hard lock (Art. 84 §1º) and 12-month reversal (Art. 83)', () => {
    const pubDate = new Date('2026-01-01T00:00:00Z');
    expect(() =>
      assertShowcaseMinimumDuration({
        inservibleSubtype: 'RECUPERAVEL',
        destination: 'VENDA_LEILAO',
        publishedAt: pubDate,
        referenceDate: new Date('2026-01-30T00:00:00Z'), // 29 days
      }),
    ).toThrowError(/30 dias/);

    expect(() =>
      assertShowcaseMinimumDuration({
        inservibleSubtype: 'RECUPERAVEL',
        destination: 'VENDA_LEILAO',
        publishedAt: pubDate,
        referenceDate: new Date('2026-01-31T00:00:00Z'), // 30 days
      }),
    ).not.toThrow();

    // IRRECUPERAVEL exempt from 30d lock
    expect(() =>
      assertShowcaseMinimumDuration({
        inservibleSubtype: 'IRRECUPERAVEL',
        destination: 'DESCARTE_SUCATA',
        publishedAt: null,
      }),
    ).not.toThrow();

    expect(
      isTransitoryAccountExpired(
        new Date('2025-01-01T00:00:00Z'),
        new Date('2025-12-31T00:00:00Z'),
      ),
    ).toBe(false);
    expect(
      isTransitoryAccountExpired(
        new Date('2025-01-01T00:00:00Z'),
        new Date('2026-01-01T00:00:00Z'),
      ),
    ).toBe(true);
  });

  it('enforces discard checklist (CNORP), public-only exchange, cession limit and private asset dual consent', () => {
    expect(() => assertPublicExchangeOnly(false)).toThrowError(/Art. 74/);
    expect(() =>
      assertDiscardChecklist({
        usefulPartsRemoved: true,
        patrimonialTagRemoved: true,
        isHazardousWaste: true,
        cnorpNumber: '',
        requiresInutilizationTerm: false,
        inutilizationTermSigned: false,
      }),
    ).toThrowError(/CNORP/);

    expect(() =>
      assertCessionDurationWithinUsefulLife({
        durationMonths: 36,
        remainingUsefulLifeMonths: 24,
        isArtWork: false,
      }),
    ).toThrowError(/Art. 88/);
    expect(() =>
      assertCessionDurationWithinUsefulLife({
        durationMonths: 120,
        remainingUsefulLifeMonths: 24,
        isArtWork: true,
      }),
    ).not.toThrow();

    expect(() =>
      assertPrivateAssetExitDualConsent({ ownerConsent: true, assetManagerAuthorization: false }),
    ).toThrowError(/Art. 94/);
  });
});
