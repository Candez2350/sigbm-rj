import { SodViolationError } from '../governance/sod-rules.js';

export const ASSET_STATUSES = [
  'INGRESSO_RECEBIDO',
  'ALMOXARIFADO_AGUARDANDO_INCORPORACAO',
  'CONTROLE_SEPARADO_CARENCIA',
  'INCORPORADO_ARMAZENADO',
  'EM_USO',
  'EM_TRANSITO_INTERNO',
  'EM_USO_CAUTELADO',
  'CEDIDO_TERCEIRO',
  'PERMITIDO_USO_PRIVADO',
  'EM_TRANSFERENCIA_EXTERNA',
  'BAIXADO_TRANSFERENCIA',
  'EM_APURACAO_SINISTRO',
  'BAIXADO_SINISTRO',
  'BAIXADO_EMERGENCIAL_RISCO',
  'EM_DESFAZIMENTO_VISTORIA',
  'BAIXA_VIDA_UTIL_CONTA_TRANSITORIA',
  'PUBLICADO_VITRINE_SISLOG',
  'REAVALIACAO_OBRIGATORIA',
  'BAIXADO_DEFINITIVO',
  'BAIXADO_OBITO_SEMOVENTE',
] as const;

export type AssetStatus = (typeof ASSET_STATUSES)[number];

export const CONTROL_REGIMES = [
  'PATRIMONIAL_INDIVIDUAL',
  'RELACAO_CARGA_SIMPLIFICADA',
  'CARENCIA_CONVENIO',
  'INCORPORADO_IMOVEL_COMPONENTE',
] as const;
export type ControlRegime = (typeof CONTROL_REGIMES)[number];

export const IDENTIFICATION_METHODS = [
  'PLAQUETA',
  'ETIQUETA_QRCODE',
  'GRAVACAO_MECANICA',
  'PIROGRAFICA',
  'FACULTATIVA_EXCECAO',
] as const;
export type IdentificationMethod = (typeof IDENTIFICATION_METHODS)[number];

export const CONSERVATION_STATES = ['EXCELENTE', 'BOM', 'REGULAR', 'PESSIMO'] as const;
export type ConservationState = (typeof CONSERVATION_STATES)[number];

export const FUNCTIONAL_CONDITIONS = ['EM_USO', 'ARMAZENADO', 'INSERVIVEL'] as const;
export type FunctionalCondition = (typeof FUNCTIONAL_CONDITIONS)[number];

export const INSERVIBLE_SUBTYPES = [
  'DESUSO_OCIOSO',
  'OBSOLETO',
  'RECUPERAVEL',
  'ANTIECONOMICO',
  'IRRECUPERAVEL',
] as const;
export type InservibleSubtype = (typeof INSERVIBLE_SUBTYPES)[number];

const ALLOWED_TRANSITIONS: Record<AssetStatus, readonly AssetStatus[]> = {
  INGRESSO_RECEBIDO: ['ALMOXARIFADO_AGUARDANDO_INCORPORACAO', 'CONTROLE_SEPARADO_CARENCIA'],
  ALMOXARIFADO_AGUARDANDO_INCORPORACAO: ['INCORPORADO_ARMAZENADO'],
  CONTROLE_SEPARADO_CARENCIA: ['INCORPORADO_ARMAZENADO'],
  INCORPORADO_ARMAZENADO: ['EM_USO', 'EM_DESFAZIMENTO_VISTORIA'],
  EM_USO: [
    'EM_TRANSITO_INTERNO',
    'EM_USO_CAUTELADO',
    'CEDIDO_TERCEIRO',
    'PERMITIDO_USO_PRIVADO',
    'EM_TRANSFERENCIA_EXTERNA',
    'EM_APURACAO_SINISTRO',
    'BAIXADO_EMERGENCIAL_RISCO',
    'EM_DESFAZIMENTO_VISTORIA',
    'BAIXADO_OBITO_SEMOVENTE',
  ],
  EM_TRANSITO_INTERNO: ['EM_USO'],
  EM_USO_CAUTELADO: ['EM_USO'],
  CEDIDO_TERCEIRO: ['INCORPORADO_ARMAZENADO'],
  PERMITIDO_USO_PRIVADO: ['INCORPORADO_ARMAZENADO'],
  EM_TRANSFERENCIA_EXTERNA: ['BAIXADO_TRANSFERENCIA'],
  BAIXADO_TRANSFERENCIA: [],
  EM_APURACAO_SINISTRO: ['BAIXADO_SINISTRO', 'EM_USO'],
  BAIXADO_SINISTRO: [],
  BAIXADO_EMERGENCIAL_RISCO: [],
  EM_DESFAZIMENTO_VISTORIA: ['BAIXA_VIDA_UTIL_CONTA_TRANSITORIA', 'INCORPORADO_ARMAZENADO'],
  BAIXA_VIDA_UTIL_CONTA_TRANSITORIA: [
    'PUBLICADO_VITRINE_SISLOG',
    'BAIXADO_DEFINITIVO',
    'REAVALIACAO_OBRIGATORIA',
  ],
  PUBLICADO_VITRINE_SISLOG: [
    'BAIXADO_TRANSFERENCIA',
    'BAIXADO_DEFINITIVO',
    'REAVALIACAO_OBRIGATORIA',
  ],
  REAVALIACAO_OBRIGATORIA: ['INCORPORADO_ARMAZENADO'],
  BAIXADO_DEFINITIVO: [],
  BAIXADO_OBITO_SEMOVENTE: [],
};

export interface TransitionGuardContext {
  patrimonialNumber: string | null;
  isIdentified: boolean;
}

export function canTransitionAssetStatus(from: AssetStatus, to: AssetStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

/**
 * Enforces state machine transitions and Art. 48 §3º (prohibited to distribute before incorporation/identification).
 */
export function assertAssetTransition(
  from: AssetStatus,
  to: AssetStatus,
  ctx?: TransitionGuardContext,
): void {
  if (!canTransitionAssetStatus(from, to)) {
    throw new SodViolationError(
      'INVALID_ASSET_TRANSITION',
      `Transição de estado inválida para bem móvel: ${from} -> ${to}.`,
    );
  }

  const distributionTargets: readonly AssetStatus[] = [
    'EM_USO',
    'EM_TRANSITO_INTERNO',
    'EM_USO_CAUTELADO',
  ];

  if (distributionTargets.includes(to) && ctx) {
    if (!ctx.patrimonialNumber || !ctx.isIdentified) {
      throw new SodViolationError(
        'ASSET_NOT_IDENTIFIED_ART48',
        'Bloqueio legal (Art. 48 §3º): é proibido distribuir ou colocar bem em uso antes da incorporação e identificação patrimonial.',
      );
    }
  }
}

export function isDepreciationStoppedStatus(status: AssetStatus): boolean {
  return (
    status === 'BAIXA_VIDA_UTIL_CONTA_TRANSITORIA' ||
    status === 'PUBLICADO_VITRINE_SISLOG' ||
    status === 'BAIXADO_DEFINITIVO' ||
    status === 'BAIXADO_TRANSFERENCIA' ||
    status === 'BAIXADO_SINISTRO' ||
    status === 'BAIXADO_EMERGENCIAL_RISCO' ||
    status === 'BAIXADO_OBITO_SEMOVENTE' ||
    status === 'CONTROLE_SEPARADO_CARENCIA' ||
    status === 'INGRESSO_RECEBIDO' ||
    status === 'ALMOXARIFADO_AGUARDANDO_INCORPORACAO'
  );
}
