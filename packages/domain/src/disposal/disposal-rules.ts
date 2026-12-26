import type { InservibleSubtype } from '../assets/asset-state-machine.js';
import type { DecretoRole } from '../governance/roles.js';
import { SodViolationError } from '../governance/sod-rules.js';
import { CalendarDeadlineService, STATUTORY_SLAS } from '../shared/deadlines.js';
import type { Money } from '../shared/money.js';

export const DISPOSAL_DESTINATIONS = [
  'DOACAO_INTERNA_ORGAO_VINCULACAO',
  'DOACAO_OUTRO_PODER_ENTE',
  'DOACAO_BEM_CULTURAL',
  'DOACAO_EXTERNA_SOCIAL',
  'PERMUTA',
  'VENDA_LEILAO',
  'DESCARTE_SUCATA',
  'INUTILIZACAO',
] as const;

export type DisposalDestination = (typeof DISPOSAL_DESTINATIONS)[number];

/**
 * 50% Inservibility Rule (Art. 21):
 * If recoveryQuote > 0.50 * estimatedMarketValue -> IRRECUPERAVEL; else -> RECUPERAVEL.
 */
export function classifyInservibleBy50PercentRule(params: {
  estimatedMarketValue: Money;
  recoveryQuote: Money;
}): InservibleSubtype {
  const halfMarketValue = params.estimatedMarketValue.multiplyRatio(1, 2);
  if (params.recoveryQuote.greaterThan(halfMarketValue)) {
    return 'IRRECUPERAVEL';
  }
  return 'RECUPERAVEL';
}

/**
 * Maker-Checker SoD (Arts. 78-86): 4 distinct signatures across the disposal lifecycle.
 */
export function assertFourDistinctDisposalSignatures(params: {
  initiatedByUserId: string;
  commissionMemberIds: string[];
  authorizedByUserId: string;
  accountedByUserId: string;
}): void {
  const set = new Set<string>([
    params.initiatedByUserId,
    params.authorizedByUserId,
    params.accountedByUserId,
  ]);
  if (set.size < 3) {
    throw new SodViolationError(
      'SOD_DISPOSAL_DUPLICATE_SIGNER',
      'Violação de SoD (Arts. 78-86): Instauração (Gestor), Autorização (Titular/Governador) e Baixa Contábil (Contabilidade) exigem servidores distintos.',
    );
  }
  const commissionConflict = params.commissionMemberIds.find(
    (m) =>
      m === params.initiatedByUserId ||
      m === params.authorizedByUserId ||
      m === params.accountedByUserId,
  );
  if (commissionConflict) {
    throw new SodViolationError(
      'SOD_DISPOSAL_COMMISSION_CONFLICT',
      `Violação de SoD (Arts. 78-86): o membro da comissão (${commissionConflict}) não pode acumular Instauração, Autorização ou Baixa Contábil.`,
    );
  }
}

/**
 * Exclusive Governor Authority (Arts. 73 §2º, 81 §1º, 93):
 * Donations to other Powers/federative entities, cultural asset donations, and Usage Permissions
 * MUST route compulsorily to GOVERNADOR — TITULAR_UG is blocked.
 */
export function requiresGovernorApproval(params: {
  destination?: DisposalDestination;
  isCulturalAsset?: boolean;
  isUsagePermission?: boolean;
}): boolean {
  if (params.isUsagePermission) return true;
  if (params.isCulturalAsset && params.destination?.startsWith('DOACAO')) return true;
  if (
    params.destination === 'DOACAO_OUTRO_PODER_ENTE' ||
    params.destination === 'DOACAO_BEM_CULTURAL'
  ) {
    return true;
  }
  return false;
}

export function assertAuthorizationAuthority(params: {
  actorRole: DecretoRole;
  requiresGovernor: boolean;
}): void {
  if (params.requiresGovernor && params.actorRole !== 'GOVERNADOR') {
    throw new SodViolationError(
      'GOVERNOR_AUTHORITY_REQUIRED',
      'Alçada exclusiva do Governador (Arts. 73 §2º, 81 §1º, 93): TITULAR_UG não pode aprovar este ato.',
    );
  }
  if (!params.requiresGovernor && !['TITULAR_UG', 'GOVERNADOR'].includes(params.actorRole)) {
    throw new SodViolationError(
      'TITULAR_AUTHORITY_REQUIRED',
      'Apenas TITULAR_UG ou GOVERNADOR pode autorizar este desfazimento.',
    );
  }
}

/**
 * Election Year Donation Lock (Art. 73 §3º / Lei nº 9.504/1997 §10):
 */
export function assertElectionYearDonationAllowed(params: {
  destination: DisposalDestination;
  referenceYear: number;
  electionYears: number[];
  electionLegalOpinionDocId?: string | null;
}): void {
  const isExternalDonation =
    params.destination === 'DOACAO_EXTERNA_SOCIAL' ||
    params.destination === 'DOACAO_OUTRO_PODER_ENTE';
  if (!isExternalDonation) return;

  if (params.electionYears.includes(params.referenceYear) && !params.electionLegalOpinionDocId) {
    throw new SodViolationError(
      'ELECTION_YEAR_DONATION_LOCK',
      `Bloqueio legal (Art. 73 §3º / Lei 9.504/1997 §10): doação externa em ano eleitoral (${params.referenceYear}) exige parecer jurídico de exceção legal anexado.`,
    );
  }
}

/**
 * Sislog Showcase 30-day Hard Lock (Art. 84 §1º):
 * Blocks advancing to sale/external donation/discard before 30 full calendar days of publication
 * (except IRRECUPERAVEL assets or entity <-> supervising body donation).
 */
export function assertShowcaseMinimumDuration(params: {
  inservibleSubtype: InservibleSubtype | null;
  destination: DisposalDestination;
  publishedAt: Date | null;
  referenceDate?: Date;
}): void {
  const exempt =
    params.inservibleSubtype === 'IRRECUPERAVEL' ||
    params.destination === 'DOACAO_INTERNA_ORGAO_VINCULACAO';

  if (exempt) return;

  if (!params.publishedAt) {
    throw new SodViolationError(
      'SHOWCASE_NOT_PUBLISHED',
      'Publicidade prévia obrigatória na Vitrine Estadual do Sislog (Art. 84 §1º).',
    );
  }

  const ref = params.referenceDate ?? new Date();
  if (
    !CalendarDeadlineService.hasElapsedCalendarDays(
      params.publishedAt,
      STATUTORY_SLAS.SISLOG_SHOWCASE_MIN_DAYS,
      ref,
    )
  ) {
    const elapsed = CalendarDeadlineService.diffInCalendarDays(params.publishedAt, ref);
    throw new SodViolationError(
      'SHOWCASE_30D_LOCK_ACTIVE',
      `Trava dura Vitrine Sislog (Art. 84 §1º): decorridos apenas ${elapsed} dia(s) corrido(s). Mínimo obrigatório: 30 dias.`,
    );
  }
}

/**
 * 12-Month Transitory Account Timeout Check (Art. 83 §§1º-2º):
 */
export function isTransitoryAccountExpired(
  transitoryEntryDate: Date,
  referenceDate: Date = new Date(),
): boolean {
  return CalendarDeadlineService.hasElapsedCalendarMonths(
    transitoryEntryDate,
    STATUTORY_SLAS.TRANSITORY_ACCOUNT_MAX_MONTHS,
    referenceDate,
  );
}

/**
 * Permuta restricted strictly to public agencies (Art. 74):
 */
export function assertPublicExchangeOnly(isRecipientPublicEntity: boolean): void {
  if (!isRecipientPublicEntity) {
    throw new SodViolationError(
      'EXCHANGE_PRIVATE_FORBIDDEN_ART74',
      'Violação legal (Art. 74): Permuta de bens móveis é exclusiva entre órgãos/entidades públicos.',
    );
  }
}

/**
 * Discard & Inutilization Checklist (Arts. 70, 76, 77):
 */
export function assertDiscardChecklist(params: {
  usefulPartsRemoved: boolean;
  patrimonialTagRemoved: boolean;
  isHazardousWaste: boolean;
  cnorpNumber?: string | null;
  requiresInutilizationTerm: boolean;
  inutilizationTermSigned: boolean;
}): void {
  if (!params.usefulPartsRemoved) {
    throw new SodViolationError(
      'DISCARD_USEFUL_PARTS_PENDING',
      'Checklist Art. 70: confirme a retirada e incorporação das partes economicamente aproveitáveis.',
    );
  }
  if (!params.patrimonialTagRemoved) {
    throw new SodViolationError(
      'DISCARD_TAG_REMOVAL_PENDING',
      'Checklist Art. 76: confirme a retirada física da plaqueta patrimonial.',
    );
  }
  if (params.isHazardousWaste && (!params.cnorpNumber || params.cnorpNumber.trim().length === 0)) {
    throw new SodViolationError(
      'DISCARD_CNORP_REQUIRED',
      'Checklist Art. 76: resíduo perigoso exige número de registro no CNORP.',
    );
  }
  if (params.requiresInutilizationTerm && !params.inutilizationTermSigned) {
    throw new SodViolationError(
      'INUTILIZATION_TERM_REQUIRED',
      'Checklist Art. 77: armas, munições, pirotécnicos, símbolos nacionais ou itens com risco de fraude exigem Termo de Inutilização.',
    );
  }
}

/**
 * Cession term limit (Art. 88 §único):
 * Cannot exceed remaining useful life in months, except works of art (isArtWork = true).
 */
export function assertCessionDurationWithinUsefulLife(params: {
  durationMonths: number;
  remainingUsefulLifeMonths: number;
  isArtWork: boolean;
}): void {
  if (params.isArtWork) return;
  if (params.durationMonths > params.remainingUsefulLifeMonths) {
    throw new SodViolationError(
      'CESSION_EXCEEDS_USEFUL_LIFE_ART88',
      `Violação Art. 88 §único: prazo da cessão (${params.durationMonths} meses) excede a vida útil remanescente (${params.remainingUsefulLifeMonths} meses). Exceção: obras de arte.`,
    );
  }
}

/**
 * Private Assets dual-consent exit (Art. 94):
 */
export function assertPrivateAssetExitDualConsent(params: {
  ownerConsent: boolean;
  assetManagerAuthorization: boolean;
}): void {
  if (!params.ownerConsent || !params.assetManagerAuthorization) {
    throw new SodViolationError(
      'PRIVATE_ASSET_DUAL_CONSENT_REQUIRED',
      'Violação Art. 94: saída de bem particular exige registro simultâneo de anuência do proprietário e autorização do responsável patrimonial.',
    );
  }
}
